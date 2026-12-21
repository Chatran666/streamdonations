/* ==========================================================================
   StreamDonations - Ceneka & YouTube Superchat Hub (Core Application Engine)
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {
    const ENTER_TYPES = ['pop', 'fade', 'slide', 'slidel', 'bounce', 'grow', 'drop', 'flip', 'spin', 'blur'];
    const EYE_SVG = '<svg class="ico-eye" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
    const APP_VERSION = '1.5.3';
    // Versión 2 (ventana propia, sin Chrome): la app corre dentro de Tauri
    const TAURI = window.__TAURI__ && window.__TAURI__.core ? window.__TAURI__ : null;
    if (TAURI) document.documentElement.classList.add('is-tauri');
    let HAD_SETTINGS = false;
    try { HAD_SETTINGS = localStorage.getItem('streamdonations_settings') !== null; } catch (e) {}
    // Limpia una donación que viene de afuera (archivos importados, editor JSON, historial guardado)
    // para que ningún campo pueda meter código en la página.
    // Texto que manda un donante: sin caracteres que den vuelta el texto (RLO y similares), sin "zalgo" infinito
    // (letras con decenas de tildes apiladas: se dejan 2 como máximo) y sin espacios de sobra en los bordes
    function cleanDonorText(v) {
        return String(v == null ? '' : v)
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '') // caracteres de control (pitidos, colores de consola)
            .replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g, '')
            .replace(/([\u0300-\u036F\u0483-\u0489\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]{2})[\u0300-\u036F\u0483-\u0489\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]+/g, '$1')
            .trim();
    }
    // Primera letra para la foto (bien aunque empiece con un emoji o una letra compuesta)
    function firstGrapheme(t) {
        t = String(t || '').trim();
        if (!t) return 'A';
        try { if (window.Intl && Intl.Segmenter) { const seg = firstGrapheme.seg || (firstGrapheme.seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' })); const it = seg.segment(t)[Symbol.iterator]().next(); if (it.value) return it.value.segment.toUpperCase(); } } catch (e) {}
        return Array.from(t)[0].toUpperCase();
    }
    function safeDonation(d) {
        d = d && typeof d === 'object' ? d : {};
        const str = (v, max) => (typeof v === 'string' || typeof v === 'number') ? String(v).slice(0, max) : ''; // ni objetos ni listas
        let amount = parseFloat(d.amount);
        if (!Number.isFinite(amount) || amount < 0 || amount > 1e9) amount = 0; // ni negativos ni infinitos
        const id = str(d.id, 100).replace(/[^A-Za-z0-9_.-]/g, '') || ('don_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5));
        const avatar = typeof d.avatar === 'string' && /^(https:\/\/[^\s"'<>()]+|data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+\/=]+)$/i.test(d.avatar) ? d.avatar : null;
        return {
            id,
            platform: ['ceneka', 'youtube', 'twitch', 'kick'].includes(d.platform) ? d.platform : 'ceneka',
            nick: cleanDonorText(str(d.nick, 80)) || 'Anónimo',
            amount,
            currency: str(d.currency, 10).replace(/[^A-Za-z]/g, '').toUpperCase() || 'ARS',
            formattedAmount: str(d.formattedAmount, 40).replace(/[<>&"'`]/g, ''),
            message: cleanDonorText(str(d.message, 2000)),
            timestamp: Number(d.timestamp) || Date.now(),
            isRead: !!d.isRead,
            tier: str(d.tier, 40).replace(/[^A-Za-z0-9-]/g, ''),
            avatar,
            isTest: !!d.isTest,
            ...(d.blocked ? { blocked: true } : {}),
            ...(d.saved ? { saved: true } : {}),
            ...(typeof d.mailH === 'string' && /^[0-9a-f]{64}$/.test(d.mailH) ? { mailH: d.mailH } : {})
        };
    }

    // Cargar base de datos previa de donaciones desde localStorage
    let initialDonations = [];
    try {
        const savedDb = localStorage.getItem('streamdonations_chats_db');
        if (savedDb) {
            const parsed = JSON.parse(savedDb);
            if (Array.isArray(parsed)) {
                initialDonations = parsed.filter(x => x && typeof x === 'object' && !Array.isArray(x)).map(x => Number(x.holdUntil) > 0 ? Object.assign(safeDonation(x), { holdUntil: Number(x.holdUntil) }) : safeDonation(x));
                console.log(`💾 Base de datos cargada automáticamente: ${initialDonations.length} chats recuperados.`);
            }
        }
    } catch (e) {
        console.warn('No se pudo cargar la base de datos previa:', e);
    }

    // --- Application State ---
    const state = {
        donations: initialDonations,
        filter: {
            search: '',
            sort: 'oldest', // fila de lectura: las más viejas arriba, las nuevas entran abajo
            platform: 'all', // 'all' | 'ceneka' | 'youtube'
            minAmount: 0,
            dateFrom: null, // Date object: solo mostrar donaciones desde esta fecha/hora
            dateTo: null, // Date object: solo mostrar donaciones hasta esta fecha/hora
            hideRead: false
        },
        layout: 'unified', // 'split' | 'unified' (se toma de la configuración guardada)
        isSimulating: false,
        simInterval: null,
        soundEnabled: false, // vienen apagados: se prenden con los botones del encabezado
        ttsEnabled: false,
        showAmounts: false, // false = solo mensajes, true = muestra $
        showOnlySaved: false, // vista "Guardados": las guardadas, leídas o no
        showOnlyRead: false, // false = solo pendientes (los leídos desaparecen), true = ver historial de leídos
        toolbarVisible: true, // visibilidad de la barra de filtros del medio
        selectedVoice: null,
        activeFocusId: null,
        audioUnlocked: false,
        overlayWindow: null,
        obsChannel: typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('obs_overlay_channel') : null,
        streamlabs: {
            socket: null,
            status: 'idle', // 'idle' | 'connecting' | 'connected' | 'error'
            processedIds: new Set()
        },
        settings: {
            slToken: '', // Streamlabs Socket API Token
            minDisplayAmount: 0, // Monto mínimo para mostrar en el panel
            obsMinAmount: null, // Monto mínimo para mostrar en OBS (null = usar el del panel, para configuraciones viejas)
            minTts: 100,
            obsHideMessage: false, // Ocultar texto del mensaje en la alerta de OBS
            obsDuration: 0, // Segundos que queda cada alerta en OBS (0 = queda hasta marcarla como leída)
            simSpeed: 10,
            simPlatforms: [], // Plataformas del simulador (vacío = todas las activas)
            simLinks: true, // El simulador manda algunos links
            simBig: 'normal', // Cuántas donaciones grandes: few | normal | many
            autoSaveDb: true, // Auto-guardado permanente en base de datos local
            soundEnabled: false,
            ttsEnabled: false,
            hotkeys: false, // Atajos de teclado (apagados de fábrica)
            globalHotkeys: false, // Versión 2: atajos Ctrl+Alt que andan aunque estés en otra ventana
            closeToTray: false, // Versión 2: al cerrar queda en la bandeja
            soundMaxSecs: 3, // El sonido de la PC se corta a los X segundos (0 = completo)
            bigSoundEnabled: false, // Sonido especial para donaciones grandes
            bigSoundMin: 10000, // Desde cuántos pesos suena el especial
            bigSoundChoice: 'fanfarria',
            bigSoundVolume: 0.9,
            bigSoundMaxSecs: 6,
            bigSoundFileVer: 0,
            bigSoundFileName: '',
            // Efecto visual para donaciones grandes
            fxEnabled: false, fxMin: 10000, fxType: 'pulse', fxColor: '#FFD700', fxPanel: true, fxObs: true,
            obsHlDim: true, obsHlBlur: 0, obsHlGrow: 0, // cómo se destaca la que leés (Replicar en OBS): opacar el resto, difuminarlo (0-3) y agrandarla (0, 8, 14, 20 %) // "Replicar en OBS": el filtro de plataforma y el orden del panel también en OBS
            fxStyle: 'arcoiris', // estilo para las donaciones grandes
            // Segunda fuente de OBS: "Destacadas" (las grandes y las de las personas que elijas)
            featOn: false, featMin: 0, featUsers: [], featMails: [], // featMails: [{ h: huella del mail, n: nombre para mostrar }] (Ceneka) featDesign: 'same', featClear: true, featSmoke: 2, featStyle: 'arcoiris',
            styles: null, // se llenan con los estilos de fábrica al cargar
            // Rangos de donadores (por lo donado en los últimos N días)
            // Color del monto según cuánto donó
            // Ventana OBS: dónde va cada cosa ('name' al lado del nombre, 'below' debajo, 'right' a la derecha, 'hidden')
            obsLayout: { amount: 'right', platform: 'right', rankIcons: 'name', rankName: 'name' },
            // Cómo se muestra la red: 'tag' etiqueta con el nombre, 'color' nombre y foto pintados con el color de la red, 'both' las dos
            obsPlatformStyle: 'tag', panelPlatformStyle: 'tag',
            obsWsEnabled: false, obsWsPort: 4455, obsWsPassword: '',
            obsTextShadow: true, // sombra suave en las letras en modo transparente real
            obsDesign: 'tarjeta', // forma de las donaciones en OBS (Tarjeta, Barra, Burbuja…) o uno propio ('c_…')
            customDesigns: [], // diseños propios: { id, name, base, p: { letras, colores, borde… } }
            obsAccum: 'off', // chip con lo que donó cada uno: off | session (este directo) | today | 30
            obsSmoke: 2, // sombra difuminada detrás de cada donación cuando el fondo está en 30% o menos (0 = nada)
            obsCardAlpha: -1, // fondo detrás de cada donación: -1 automático (según el diseño) o 0…100
            panelDesign: 'tarjeta', // diseño de las donaciones en el panel ('same' = igual que OBS)
            panelCardColor: '', panelCardText: '', panelCardAlpha: -1, // colores de la tarjeta en el panel ('' / -1 = automático)
            customIcons: [], // imágenes propias para los rangos: [{ id, name }] (el archivo queda guardado en esta PC)
            amtColorsEnabled: false, amtColorsPanel: true, amtColorsObs: true,
            amtColors: [
                { min: 0, color: '#34D399' },
                { min: 2000, color: '#60A5FA' },
                { min: 10000, color: '#FBBF24' },
                { min: 50000, color: '#F87171' }
            ],
            ranksEnabled: false, ranksDays: 30, ranksPanel: true, ranksObs: true, ranksShowName: true,
            ranks: [
                { name: 'Seguidor', mode: 'manual', users: '', icon: 'heart', color: '#F472B6', count: 1 },
                { name: 'Colaborador', min: 5000, icon: 'star', color: '#60A5FA', count: 1 },
                { name: 'Mecenas', min: 20000, icon: 'gem', color: '#A78BFA', count: 2 },
                { name: 'Leyenda', min: 50000, icon: 'crown', color: '#FBBF24', count: 3, badgeColor: '#FBBF24', style: 'dorado' }
            ],
            showAmounts: false,
            voiceName: '', // Voz elegida para la lectura (vacío = primera voz en español)
            usdRate: 0, // Cotización a mano: tu moneda por US$1 (0 = no convertir)
            fxCountry: '', // País (define tu moneda). Vacío = el de Windows
            fxMode: 'auto', // 'auto' = la app busca la cotización sola; 'manual' = la que escribas
            fxArType: 'oficial', // Argentina: qué dólar usar (oficial, bolsa = MEP, blue, mayorista, tarjeta)
            sessionStart: Date.now(), // Inicio del directo actual (botón "Directo")
            goalEnabled: false,
            goalTitle: '',
            goalTarget: 0,
            goalStart: Date.now(),
            goalShowInObs: true,
            goalResetOnSession: true,
            linksInPanel: true, // Links de los mensajes como botón para abrir (con confirmación)
            panelLinkFull: false, // En el panel: false = solo el sitio, true = dirección completa
            obsLinkMode: 'hide', // En OBS: 'hide' = "🔗 link" | 'domain' = "🔗 youtube.com" | 'full' = dirección completa
            ttsLinkMode: 'domain', // En la voz: 'domain' = "link de youtube.com" | 'omit' = no lo menciona
            voiceRate: 1, // Velocidad de la voz
            voicePitch: 1, // Tono de la voz
            voiceVolume: 1, // Volumen de la voz
            layout: 'unified', // Vista por defecto: 'unified' (todo junto) | 'split' (columnas)
            splitColumns: [], // Columnas elegidas para la vista dividida (ninguna por defecto)
            seChannels: [], // StreamElements: [{ label, token }] (un JWT por canal: YouTube, Twitch, Kick...)
            kickUsd: 0.01, // Valor aproximado de 1 KICK en dólares (para totales y meta)
            theme: 'oscuro', // Tema de colores: oscuro | claro | verde | violeta | fuego | cyan | custom
            customAccent: '#00E676', // Color elegido para el tema personalizado
            panelTextScale: 1, // Tamaño del texto de las tarjetas del panel (1 = 100%)
            obsTextScale: 1, // Tamaño del texto de las alertas en la ventana de OBS
            obsAmountScale: 0.8, // Tamaño de los montos ($) en OBS, relativo al texto
            bannedWords: '', // Palabras prohibidas (una por línea o con comas; * al final = variantes)
            censorObs: true, censorTts: true, censorPanel: false,
            blockedUsers: '', // Usuarios bloqueados (uno por línea)
            obsDelayOn: false, obsDelay: 5, // Retraso antes de mostrar en OBS (para descartar a tiempo)
            lite: false, // Modo liviano: sin efectos ni animaciones decorativas, voz de Windows
            obsExit: 'fade', // Cómo se va de OBS al marcarla leída
            obsAck: 'off', // Toque al marcarla leída: color del diseño, de la plataforma, blanco o nada (de entrada, nada)
            obsWinBtn: false,
            readMode: false, // modo lectura (experto): una destacada a la vez
            obsCursor: true, // mostrar tu mouse en el directo (viene prendido; se apaga en modo experto) // botón "Modo OBS" (ventana aparte) en la barra; la "Vista OBS" lo reemplaza
            obsShowBtn: false, // mostrar el tilde u ojito en la fuente de OBS por link (lo ve el público)
            obsEnter: 'pop', // Cómo aparece en OBS
            readIcon: 'check', // Ícono de "leído": tilde u ojo
            obsCard: null, // Imagen de esquina y de fondo de las tarjetas de OBS
            statsMode: 'normal', statsSize: 100, // Contadores de arriba: normal, compacto u ocultos, y su tamaño
            obsGap: null, // Separación entre tarjetas de OBS en px (null = la del diseño)
            obsCardWidth: 'auto', obsCardAlign: 'center' // Ancho de las tarjetas de OBS: 'auto' (el del diseño), un número en px o 'full'
        },
        lastReadId: null
    };

    // ---- Efectos y rangos: valores permitidos (todo lo que se muestra pasa por acá) ----
    const HEX_RE = /^#[0-9a-fA-F]{6}$/;
    const FX_TYPES = ['pulse', 'glow', 'rainbow', 'shine'];
    const RANK_FX = ['none', 'shine', 'pulse', 'glow', 'rainbow'];
    // ---- Estilos: un "look" con nombre que pinta cada parte de la donación ----
    const STYLE_PARTS = ['card', 'msg', 'nick', 'rank', 'amount'];
    const BOX_FX = ['none', 'pulse', 'glow', 'breathe', 'neon', 'rainbow', 'gradient', 'snake', 'snake-left', 'snake2', 'dash', 'tick', 'shine', 'double'];
    const TEXT_FX = ['none', 'glow', 'neon', 'breathe', 'pulse', 'rainbow', 'gradient'];
    const BADGE_FX = ['none', 'shine', 'pulse', 'glow', 'breathe', 'neon', 'rainbow', 'gradient'];
    const PART_FX = { card: BOX_FX, msg: BOX_FX, nick: TEXT_FX, amount: TEXT_FX, rank: BADGE_FX };
    const TWO_COLOR_FX = new Set(['gradient', 'snake', 'snake-left', 'snake2', 'double']);
    const NO_COLOR_FX = new Set(['none', 'rainbow']);
    const GLOW_FX = new Set(['glow', 'breathe', 'neon']); // se recortan con el fondo transparente de OBS
    const sp = (fx, c1, c2) => ({ fx, c1: c1 || '#FFD700', c2: c2 || '#FF4D00', gi: 1, sp: 1 });
    const DEFAULT_STYLES = [
        { id: 'dorado', name: 'Dorado brillante', parts: { card: sp('glow', '#FFD700'), rank: sp('shine', '#FFD700'), amount: sp('glow', '#FFD700') } },
        { id: 'neon-rosa', name: 'Neón rosa', parts: { card: sp('neon', '#FF2BD6'), nick: sp('neon', '#FF2BD6') } },
        { id: 'serpiente', name: 'Serpiente', parts: { card: sp('snake', '#22D3EE', '#A78BFA'), rank: sp('glow', '#22D3EE') } },
        { id: 'arcoiris', name: 'Arcoíris', parts: { card: sp('rainbow'), nick: sp('rainbow') } },
        { id: 'fuego', name: 'Fuego', parts: { card: sp('snake2', '#FF4D00', '#FFC800'), nick: sp('gradient', '#FF4D00', '#FFC800'), amount: sp('glow', '#FF7A00') } },
        { id: 'suave', name: 'Suave', parts: { card: sp('breathe', '#60A5FA') } }
    ];
    function cleanPart(p, part) {
        if (!p || typeof p !== 'object') return null;
        const fx = (PART_FX[part] || []).includes(p.fx) ? p.fx : 'none';
        if (fx === 'none') return null;
        const num = (v, lo, hi, d) => { const n = parseFloat(v); return isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
        return { fx, c1: HEX_RE.test(p.c1 || '') ? p.c1 : '#FFD700', c2: HEX_RE.test(p.c2 || '') ? p.c2 : '#FF4D00', gi: num(p.gi, 0.3, 2.5, 1), sp: num(p.sp, 0.3, 2.5, 1) };
    }
    function cleanStyles(list) {
        if (!Array.isArray(list)) return JSON.parse(JSON.stringify(DEFAULT_STYLES));
        const seen = new Set();
        return list.filter(x => x && typeof x === 'object' && /^[a-z0-9-]{1,40}$/.test(x.id || '') && !seen.has(x.id) && seen.add(x.id)).slice(0, 30).map(x => {
            const parts = {};
            STYLE_PARTS.forEach(k => { const c = cleanPart(x.parts && x.parts[k], k); if (c) parts[k] = c; });
            return { id: x.id, name: String(x.name || '').replace(/[<>]/g, '').trim().slice(0, 30) || 'Estilo', parts };
        });
    }
    const partVars = (p) => `--c1:${p.c1};--c2:${p.c2};--gi:${p.gi};--sp:${p.sp}`;
    // Texto blanco o negro según el color de fondo, para que siempre se lea
    function inkFor(hex) {
        if (!HEX_RE.test(hex || '')) return '#fff';
        const n = parseInt(hex.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
        return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#111' : '#fff';
    }
    // ---- Íconos de los rangos: Font Awesome (fa:), marcas (fab:), emoji (emoji:) o imagen propia (img:) ----
    const ICON_LIB = window.SD_ICONS || { solid: [], brands: [], es: {}, emojis: [] };
    const FA_SOLID = new Set(ICON_LIB.solid.flatMap(e => e.split('|')));
    const FA_BRANDS = new Set(ICON_LIB.brands.flatMap(e => e.split('|')));
    const EMOJI_RE = /^[^\x00-\x7F]{1,16}$/u;
    const IMG_ID_RE = /^[a-z0-9]{6,24}$/;
    function cleanIcon(v) {
        v = String(v || '');
        if (FA_SOLID.has(v)) return 'fa:' + v; // formato viejo: solo el nombre
        const m = /^(fa|fab|emoji|img):(.+)$/u.exec(v);
        if (!m) return 'fa:star';
        if (m[1] === 'fa' && FA_SOLID.has(m[2])) return v;
        if (m[1] === 'fab' && FA_BRANDS.has(m[2])) return v;
        if (m[1] === 'emoji' && EMOJI_RE.test(m[2])) return v;
        if (m[1] === 'img' && IMG_ID_RE.test(m[2])) return v;
        return 'fa:star';
    }
    // Imágenes propias: se guardan en esta PC (como el sonido propio) y se cargan una vez
    const customIconUrls = {};
    function loadCustomIcons() {
        if (!window.SDStore) return Promise.resolve();
        const list = Array.isArray(state.settings.customIcons) ? state.settings.customIcons : [];
        return Promise.all(list.map(ic => customIconUrls[ic.id] ? null : SDStore.get('icon:' + ic.id).then(blob => {
            if (blob) customIconUrls[ic.id] = URL.createObjectURL(blob);
        }).catch(() => {}))).then(() => { if (typeof render === 'function') render(); });
    }
    function iconHTML(icon, count) {
        icon = cleanIcon(icon);
        const n = Math.min(5, Math.max(1, parseInt(count) || 1));
        const [kind, val] = [icon.slice(0, icon.indexOf(':')), icon.slice(icon.indexOf(':') + 1)];
        let one;
        if (kind === 'fa') one = `<i class="fa-solid fa-${val}"></i>`;
        else if (kind === 'fab') one = `<i class="fa-brands fa-${val}"></i>`;
        else if (kind === 'emoji') one = `<span class="rank-emoji">${escapeHTML(val)}</span>`;
        else one = customIconUrls[val] ? `<img class="rank-img" src="${customIconUrls[val]}" alt="">` : `<i class="fa-solid fa-image"></i>`;
        return Array.from({ length: n }, () => one).join('');
    }
    const LAYOUT_SPOTS = ['name', 'below', 'right', 'hidden'];
    const LAYOUT_DEFAULT = { amount: 'right', platform: 'right', rankIcons: 'name', rankName: 'name' };
    function cleanObsLayout(o) {
        o = o && typeof o === 'object' ? o : {};
        const out = {};
        Object.keys(LAYOUT_DEFAULT).forEach(k => { out[k] = LAYOUT_SPOTS.includes(o[k]) ? o[k] : LAYOUT_DEFAULT[k]; });
        return out;
    }
    function cleanAmtColors(list) {
        if (!Array.isArray(list)) return [];
        return list.filter(r => r && typeof r === 'object').slice(0, 10).map(r => ({
            min: Math.max(0, Math.round(parseFloat(r.min) || 0)),
            color: HEX_RE.test(r.color || '') ? r.color : '#34D399'
        }));
    }
    function cleanRanks(list) {
        if (!Array.isArray(list)) return [];
        return list.filter(r => r && typeof r === 'object').slice(0, 10).map(r => ({
            name: String(r.name || '').replace(/[<>]/g, '').trim().slice(0, 24) || 'Rango',
            mode: r.mode === 'manual' ? 'manual' : 'auto', // 'auto' = por monto donado, 'manual' = lo das vos
            min: Math.max(0, Math.round(parseFloat(r.min) || 0)),
            users: String(r.users || '').split(/[\n,]+/).map(u => u.trim().replace(/^@+/, '').replace(/[<>]/g, '').slice(0, 60)).filter(Boolean).slice(0, 500).join('\n'),
            icon: cleanIcon(r.icon),
            color: HEX_RE.test(r.color || '') ? r.color : '#60A5FA',
            count: Math.min(5, Math.max(1, parseInt(r.count) || 1)),
            style: /^[a-z0-9-]{1,40}$/.test(r.style || '') ? r.style : '',
            badgeColor: HEX_RE.test(r.badgeColor || '') ? r.badgeColor : '', // color del cartel con el nombre ('' = el del rango)
            badgeFx: RANK_FX.includes(r.badgeFx) ? r.badgeFx : 'none'
        }));
    }

    // Cargar configuraciones guardadas de localStorage
    const SETTINGS_DEFAULTS = JSON.parse(JSON.stringify(state.settings));
    let savedFxOn = false; // tenía prendido el "efecto para donaciones grandes" de antes de los estilos
    try {
        const saved = localStorage.getItem('streamdonations_settings');
        if (saved) {
            const parsed = JSON.parse(saved);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) { state.settings = { ...state.settings, ...parsed }; savedFxOn = parsed.fxEnabled === true && !Array.isArray(parsed.styles); }
            // Quien ya usaba la app (antes de elegir país) la tenía en pesos argentinos: se queda en Argentina
            if (parsed && typeof parsed === 'object' && parsed.fxCountry === undefined && (parsed.tutorialDone || parsed.hideWelcome || parsed.seChannels || parsed.usdRate !== undefined)) state.settings.fxCountry = 'AR';
        }
    } catch (e) {}
    // 2.9.11: el diseño "Compacto" se sacó; quien lo tenía pasa a "Tarjeta"
    if (state.settings.obsDesign === 'compacto') state.settings.obsDesign = 'tarjeta';
    // 1.0.2: sin cartelitos por cada donación nueva (ya aparece en la lista)
    if (!state.settings.v102) { state.settings.donationToasts = false; state.settings.v102 = true; }
    // 1.0.4: el mouse en el directo viene prendido
    if (!state.settings.v104) { state.settings.obsCursor = true; state.settings.v104 = true; }
    // 1.0.1: con una sola vista, el mínimo "del panel" y el "de OBS" son lo mismo: queda solo el de OBS
    if ((state.settings.minDisplayAmount || 0) > 0) {
        if (!(state.settings.obsMinAmount > 0)) state.settings.obsMinAmount = state.settings.minDisplayAmount;
        state.settings.minDisplayAmount = 0;
    }
    if (state.settings.panelDesign === 'compacto') state.settings.panelDesign = 'tarjeta';
    // Cada opción tiene que ser del tipo que espera la app (una copia vieja, rota o armada a propósito no la rompe)
    Object.keys(SETTINGS_DEFAULTS).forEach(k => {
        const def = SETTINGS_DEFAULTS[k], v = state.settings[k];
        if (def === null || def === undefined || v === undefined) return;
        if (typeof def === 'boolean' && typeof v !== 'boolean') state.settings[k] = def;
        else if (typeof def === 'string' && typeof v !== 'string') state.settings[k] = def;
        else if (typeof def === 'number' && !(typeof v === 'number' && isFinite(v))) {
            const n = Number(v);
            state.settings[k] = (v !== '' && v !== null && isFinite(n)) ? n : def;
        }
        else if (Array.isArray(def) && !Array.isArray(v)) state.settings[k] = def;
        else if (def && typeof def === 'object' && !Array.isArray(def) && (!v || typeof v !== 'object' || Array.isArray(v))) state.settings[k] = def;
    });
    {
        const PL = ['youtube', 'twitch', 'kick'];
        const chs = Array.isArray(state.settings.seChannels) ? state.settings.seChannels : [];
        state.settings.seChannels = chs.filter(c => c && typeof c === 'object').slice(0, 6).map(c => ({
            label: String(c.label || '').slice(0, 40),
            token: String(c.token || '').trim().slice(0, 4000),
            platform: ['auto', 'none', ...PL].includes(c.platform) ? c.platform : 'auto',
            detected: PL.includes(c.detected) ? c.detected : ''
        }));
        if (typeof state.settings.slToken !== 'string') state.settings.slToken = '';
        if (Array.isArray(state.settings.splitColumns)) state.settings.splitColumns = state.settings.splitColumns.filter(k => ['ceneka', ...PL].includes(k));
        if (state.settings.language !== 'en') state.settings.language = 'es';
        state.settings.fxType = FX_TYPES.includes(state.settings.fxType) ? state.settings.fxType : 'pulse';
        state.settings.fxColor = HEX_RE.test(state.settings.fxColor || '') ? state.settings.fxColor : '#FFD700';
        state.settings.customIcons = (Array.isArray(state.settings.customIcons) ? state.settings.customIcons : [])
            .filter(ic => ic && IMG_ID_RE.test(ic.id || '')).slice(0, 40).map(ic => ({ id: ic.id, name: String(ic.name || '').replace(/[<>]/g, '').slice(0, 60) }));
        // 1.11: estilos. Lo que estaba en "efecto para donaciones grandes" pasa a ser un estilo
        if (!Array.isArray(state.settings.styles)) {
            state.settings.styles = JSON.parse(JSON.stringify(DEFAULT_STYLES));
            if (savedFxOn && state.settings.fxType) {
                const t = FX_TYPES.includes(state.settings.fxType) ? state.settings.fxType : 'pulse';
                if (t === 'rainbow') state.settings.fxStyle = 'arcoiris';
                else { state.settings.styles.unshift({ id: 'grande', name: 'Donación grande', parts: { card: sp(t, state.settings.fxColor) } }); state.settings.fxStyle = 'grande'; }
            }
        }
        state.settings._styles111 = true;
        state.settings.styles = cleanStyles(state.settings.styles);
        if (state.settings.fxStyle && !state.settings.styles.some(x => x.id === state.settings.fxStyle)) state.settings.fxStyle = '';
        if (state.settings.featStyle && !state.settings.styles.some(x => x.id === state.settings.featStyle)) state.settings.featStyle = '';
        if (!Array.isArray(state.settings.featUsers)) state.settings.featUsers = [];
        state.settings.featMails = (Array.isArray(state.settings.featMails) ? state.settings.featMails : []).filter(x => x && /^[0-9a-f]{64}$/.test(x.h)).map(x => ({ h: x.h, n: String(x.n || '').slice(0, 80) })).slice(0, 200);
        state.settings.ranks = cleanRanks(state.settings.ranks);
        state.settings.amtColors = cleanAmtColors(state.settings.amtColors);
        state.settings.obsLayout = cleanObsLayout(state.settings.obsLayout);
        ['obsPlatformStyle', 'panelPlatformStyle'].forEach(k => { if (!['tag', 'color', 'both'].includes(state.settings[k])) state.settings[k] = 'tag'; });
    }
    if (state.settings.hideLinksInObs === false && !state.settings._migratedObsLinks) {
        state.settings.obsLinkMode = 'full';
    }
    state.settings._migratedObsLinks = true;
    delete state.settings.hideLinksInObs;
    if (state.settings.obsMinAmount === null || state.settings.obsMinAmount === undefined) {
        state.settings.obsMinAmount = state.settings.minDisplayAmount || 0;
    }
    if (!Array.isArray(state.settings.splitColumns)) state.settings.splitColumns = [];
    delete state.settings.platforms;
    if (!Array.isArray(state.settings.seChannels)) state.settings.seChannels = [];
    // Los colores guardados tienen que ser colores (#RRGGBB): se usan dentro de estilos
    ['customAccent', 'obsCustomAccent', 'customText', 'obsCustomText', 'obsCardColor', 'panelCardColor', 'panelCardText'].forEach(k => {
        if (state.settings[k] !== undefined && !/^#[0-9a-fA-F]{6}$/.test(state.settings[k] || '')) delete state.settings[k];
    });
    // Simulador: ahora por defecto una donación cada 5 segundos
    if (!state.settings._sim5Migrated) {
        if (!state.settings.simSpeed || state.settings.simSpeed === 4) state.settings.simSpeed = 5;
        state.settings._sim5Migrated = true;
    }
    // 1.10.2: simulador cada 10 segundos, y sonido y voz arrancan apagados (se prenden con los botones del encabezado)
    if (!state.settings._defaults1102) {
        if (!state.settings.simSpeed || state.settings.simSpeed === 5) state.settings.simSpeed = 10;
        state.settings.soundEnabled = false;
        state.settings.ttsEnabled = false;
        state.settings._defaults1102 = true;
        try { localStorage.setItem('streamdonations_settings', JSON.stringify(state.settings)); } catch (e) {}
    }
    if (!state.settings._obsStayMigrated) {
        state.settings.obsDuration = 0; // por defecto las alertas quedan en OBS hasta marcarlas como leídas
        state.settings._obsStayMigrated = true;
    }
    state.layout = 'obs'; // una sola vista: lo que ves en la app es lo que ve tu público
    document.documentElement.classList.toggle('hotkeys-off', !state.settings.hotkeys);
    state.soundEnabled = state.settings.soundEnabled === true;
    state.ttsEnabled = state.settings.ttsEnabled === true;
    state.showAmounts = !!state.settings.showAmounts;

    // Si el espacio de la app se llena no se puede guardar: hay que avisar (antes se perdía en silencio)
    var storageFull = false;
    function storageStatus(ok) {
        if (ok === !storageFull) return;
        storageFull = !ok;
        let bar = document.getElementById('storage-full-bar');
        if (storageFull && !bar && document.body) {
            bar = document.createElement('div');
            bar.id = 'storage-full-bar'; bar.className = 'storage-full-bar'; bar.setAttribute('role', 'alert');
            bar.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> <span>No se está guardando: el espacio de la app está lleno. Exportá y borrá chats viejos para que no se pierdan los nuevos.</span> <button type="button" class="btn btn-sm" id="storage-full-go">Liberar espacio</button>';
            document.body.appendChild(bar);
            bar.querySelector('#storage-full-go').addEventListener('click', () => { if (typeof openSettings === 'function') openSettings('datos'); });
        }
        if (bar) bar.hidden = !storageFull;
    }
    function persistSettings() {
        try {
            localStorage.setItem('streamdonations_settings', JSON.stringify(state.settings));
            return true;
        } catch (e) { storageStatus(false); return false; }
    }
    persistSettings(); // fija sessionStart/goalStart la primera vez

    // Función de persistencia automática en base de datos local
    function saveDonationsToStorage() {
        // Las donaciones de prueba desaparecen apenas las tildás (la del frasquito, además, nunca se guarda)
        if (state.donations.some(d => d.isTest && d.isRead && !d.saved)) {
            state.donations = state.donations.filter(d => !(d.isTest && d.isRead && !d.saved));
            if (typeof updateTestCount === 'function') { try { updateTestCount(); } catch (e) {} }
        }
        if (typeof syncNoteChanges === 'function') { try { syncNoteChanges(); } catch (e) {} }
        if (state.settings.autoSaveDb !== false) {
            try {
                localStorage.setItem('streamdonations_chats_db', JSON.stringify(state.donations.filter(d => !d.quickTest).map(d => d.quietHold ? Object.assign({}, d, { quietHold: undefined }) : d)));
                storageStatus(true);
                return true;
            } catch (e) {
                console.error('Error guardando en base de datos local:', e);
                storageStatus(false);
                return false;
            }
        }
    }

    // --- Audio Context for Sound Effects ---
    let audioCtx = null;

    function initAudioContext() {
        if (!audioCtx) {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        if (audioCtx.state === 'suspended') {
            audioCtx.resume();
        }
    }

    document.body.addEventListener('click', () => {
        initAudioContext();
    }, { once: false });

    // --- Sonido de alerta: sonidos propios o un archivo de la PC (uno normal y uno "especial") ---
    const customSounds = {}; // clave del archivo -> { ver, url }
    function loadCustomSound(ver, key) {
        key = key || 'alertSound';
        const c = customSounds[key] || (customSounds[key] = { ver: -1, url: null });
        if (!window.SDStore || ver === c.ver) return Promise.resolve(c.url);
        c.ver = ver;
        return SDStore.get(key).then(blob => {
            if (c.url) URL.revokeObjectURL(c.url);
            c.url = blob ? URL.createObjectURL(blob) : null;
            return c.url;
        });
    }
    let playingCustom = null;

    function tone(type, freqs, step, dur, vol, start) {
        const now = audioCtx.currentTime + (start || 0);
        freqs.forEach((f, i) => {
            const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
            osc.type = type;
            osc.frequency.setValueAtTime(f, now + i * step);
            gain.gain.setValueAtTime(0.0001, now + i * step);
            gain.gain.exponentialRampToValueAtTime(vol, now + i * step + 0.01);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + i * step + dur);
            osc.connect(gain); gain.connect(audioCtx.destination);
            osc.start(now + i * step); osc.stop(now + i * step + dur + 0.02);
        });
    }

    // maxSecs: el sonido de la PC se corta a los X segundos (0 = completo)
    function playSoundChoice(choice, tier, volume, ver, key, maxSecs) {
        const vol = clampNum(volume, 0, 1, 0.8);
        if (vol <= 0) return;
        const big = tier && /red|ruby|magenta|pink/.test(tier);
        if (choice === 'pc') {
            loadCustomSound(ver || 0, key).then(url => {
                if (!url) { playSoundChoice(key === 'alertSoundBig' ? 'fanfarria' : 'campana', tier, vol); return; }
                if (playingCustom) { try { playingCustom.pause(); } catch (e) {} }
                const a = new Audio(url);
                a.volume = vol;
                playingCustom = a;
                const secs = parseFloat(maxSecs) || 0;
                if (secs > 0) {
                    // Baja el volumen en el último cuarto de segundo para que no corte de golpe
                    setTimeout(() => { if (playingCustom === a) a.volume = vol * 0.4; }, Math.max(0, secs * 1000 - 250));
                    setTimeout(() => { try { a.pause(); } catch (e) {} if (playingCustom === a) playingCustom = null; }, secs * 1000);
                }
                a.play().catch(() => {});
            });
            return;
        }
        initAudioContext();
        if (choice === 'pop') {
            // Un "pop" muy corto
            const now = audioCtx.currentTime;
            const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(big ? 900 : 700, now);
            osc.frequency.exponentialRampToValueAtTime(big ? 1800 : 1400, now + 0.06);
            gain.gain.setValueAtTime(0.0001, now);
            gain.gain.exponentialRampToValueAtTime(0.35 * vol, now + 0.01);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
            osc.connect(gain); gain.connect(audioCtx.destination);
            osc.start(now); osc.stop(now + 0.14);
        } else if (choice === 'ding') {
            // Una sola nota corta
            tone('sine', [big ? 1567.98 : 1318.5], 0, 0.28, 0.3 * vol);
        } else if (choice === 'gota') {
            // Gota de agua
            const now = audioCtx.currentTime;
            const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(1200, now);
            osc.frequency.exponentialRampToValueAtTime(big ? 500 : 400, now + 0.15);
            gain.gain.setValueAtTime(0.0001, now);
            gain.gain.exponentialRampToValueAtTime(0.4 * vol, now + 0.01);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
            osc.connect(gain); gain.connect(audioCtx.destination);
            osc.start(now); osc.stop(now + 0.2);
        } else if (choice === 'fanfarria') {
            // Fanfarria corta de festejo (pensada para el sonido especial)
            tone('triangle', [523.3, 659.3, 784], 0.11, 0.2, 0.32 * vol);
            tone('triangle', [1046.5], 0, 0.6, 0.34 * vol, 0.36);
            tone('sine', [1318.5], 0, 0.55, 0.18 * vol, 0.38);
        } else if (choice === 'moneda') {
            // Dos notas cortas y brillantes, como una moneda
            tone('square', big ? [1318.5, 1975.5] : [987.8, 1318.5], 0.08, big ? 0.45 : 0.35, 0.12 * vol);
        } else if (choice === 'arcade') {
            // Arpegio rápido hacia arriba
            tone('triangle', big ? [523.3, 659.3, 784, 1046.5, 1318.5] : [523.3, 659.3, 784, 1046.5], 0.06, 0.18, 0.35 * vol);
        } else {
            // Campanita (el sonido de siempre)
            const now = audioCtx.currentTime;
            const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
            osc.connect(gain); gain.connect(audioCtx.destination);
            let f1 = 523.25, f2 = 659.25, f3 = 783.99;
            if (big) { f1 = 659.25; f2 = 783.99; f3 = 1046.50; }
            osc.type = 'sine';
            osc.frequency.setValueAtTime(f1, now);
            osc.frequency.exponentialRampToValueAtTime(f2, now + 0.1);
            osc.frequency.exponentialRampToValueAtTime(f3, now + 0.2);
            gain.gain.setValueAtTime(0.3 * vol / 0.8, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
            osc.start(now); osc.stop(now + 0.5);
        }
    }

    // ---- Efecto para donaciones grandes ----
    function fxFor(d, where) {
        const st = state.settings;
        if (!d || !st.fxEnabled || (where === 'obs' ? st.fxObs === false : st.fxPanel === false)) return null;
        const min = parseFloat(st.fxMin) || 0;
        const ars = toARS(d);
        if (ars === null || ars < min || (min <= 0 && ars <= 0)) return null;
        return st.fxStyle ? { style: st.fxStyle } : null;
    }
    function styleById(id, list) { return (list || state.settings.styles || []).find(x => x.id === id) || null; }
    // Partes con efecto para esta donación: primero las del estilo del rango; la donación grande pisa las que también tenga
    function mergedStyle(d, where, rank) {
        const out = {};
        if (rank === undefined) rank = d && !d.blocked ? rankFor(d.nick, where, d.isTest) : null;
        const rs = rank && rank.style ? styleById(rank.style) : null;
        if (rs) Object.assign(out, rs.parts);
        const big = fxFor(d, where);
        const bs = big ? styleById(big.style) : null;
        if (bs) Object.assign(out, bs.parts);
        return Object.keys(out).length ? out : null;
    }
    // ---- Fuente "Destacadas": ¿esta donación va también a la segunda fuente de OBS? ----
    function featValue(d) { return toARS(d); } // en tu moneda (lo que llega en otra se convierte con la cotización)
    function isFeatured(d) {
        const st = state.settings;
        if (!d || !st.featOn || d.blocked) return false;
        if (!d.isTest && d.mailH && (st.featMails || []).some(x => x && x.h === d.mailH)) return true;
        if (!d.isTest && (st.featUsers || []).some(n => nickKey(n) === nickKey(d.nick))) return true;
        const min = parseFloat(st.featMin) || 0;
        if (min <= 0) return false;
        const v = featValue(d);
        return v !== null && v >= min;
    }
    function featStyleFor(d) {
        const base = mergedStyle(d, 'obs') || {};
        const fs = state.settings.featStyle ? styleById(state.settings.featStyle) : null;
        return fs ? Object.assign({}, base, fs.parts) : base;
    }
    const ringHTML = (p) => p ? `<span class="sfx-ring sfx-${p.fx}" style="${partVars(p)}" aria-hidden="true"></span>` : '';
    const tfxAttr = (p) => p ? { cls: ` tfx tfx-${p.fx}`, style: partVars(p) } : { cls: '', style: '' };

    // ---- Color del monto según cuánto donó ----
    function amountColor(d, where) {
        const st = state.settings;
        if (!d || !st.amtColorsEnabled || (where === 'obs' ? st.amtColorsObs === false : st.amtColorsPanel === false)) return '';
        const ars = toARS(d);
        if (ars === null || ars <= 0) return '';
        let best = null;
        (st.amtColors || []).forEach(r => { if (ars >= r.min && (!best || r.min >= best.min)) best = r; });
        return best && HEX_RE.test(best.color) ? best.color : '';
    }

    // ---- Rangos de donadores: lo donado por cada nombre en los últimos N días (en pesos) ----
    let rankCache = { key: '', totals: new Map() }, testRankCache = { key: '', totals: new Map() };
    // test = true: solo las donaciones de prueba (cuentan aparte y se borran con ellas)
    function donorTotals(test) {
        const st = state.settings;
        const days = Math.min(3650, Math.max(1, parseInt(st.ranksDays) || 30));
        const dayKey = Math.floor(Date.now() / 3600000); // se recalcula al menos cada hora
        const last = state.donations[0];
        const key = [state.donations.length, last && last.id, days, dayKey, ratePerUsd(), st.kickUsd].join('|');
        const cache = test ? testRankCache : rankCache;
        if (cache.key === key) return cache.totals;
        const since = Date.now() - days * 86400000;
        const totals = new Map();
        state.donations.forEach(d => {
            if (!!d.isTest !== !!test || (d.timestamp || 0) < since) return;
            const v = toARS(d);
            if (!v || v <= 0) return;
            const k = nickKey(d.nick);
            if (k) totals.set(k, (totals.get(k) || 0) + v);
        });
        if (test) testRankCache = { key, totals }; else rankCache = { key, totals };
        return totals;
    }
    // ---- Pruebas: bloqueos y rangos dados a nicks de prueba. No tocan los de verdad y se borran con las pruebas ----
    const testBox = { blocked: new Set(), ranks: new Map() };
    try {
        const tb = JSON.parse(localStorage.getItem('sd_test_box') || 'null');
        if (tb && Array.isArray(tb.blocked)) tb.blocked.forEach(k => typeof k === 'string' && testBox.blocked.add(k.slice(0, 60)));
        if (tb && Array.isArray(tb.ranks)) tb.ranks.forEach(x => Array.isArray(x) && typeof x[0] === 'string' && Number.isInteger(x[1]) && testBox.ranks.set(x[0].slice(0, 60), x[1]));
    } catch (e) {}
    function saveTestBox() {
        try {
            if (!testBox.blocked.size && !testBox.ranks.size) localStorage.removeItem('sd_test_box');
            else localStorage.setItem('sd_test_box', JSON.stringify({ blocked: [...testBox.blocked], ranks: [...testBox.ranks] }));
        } catch (e) {}
    }
    function clearTestBox() { testBox.blocked.clear(); testBox.ranks.clear(); saveTestBox(); testRankCache.key = ''; }
    function rankFor(nick, where, test) {
        const st = state.settings;
        if (!st.ranksEnabled || (where === 'obs' ? st.ranksObs === false : st.ranksPanel === false)) return null;
        const key = nickKey(nick);
        if (!key) return null;
        const total = donorTotals(test).get(key) || 0;
        // Un rango dado a mano gana sobre el que se ganó por monto
        let best;
        if (test) { const ri = testBox.ranks.get(key); best = ri != null && (st.ranks || [])[ri] && st.ranks[ri].mode === 'manual' ? st.ranks[ri] : null; }
        else best = (st.ranks || []).find(r => r.mode === 'manual' && manualUsers(r).has(key)) || null;
        if (!best && total > 0) {
            (st.ranks || []).forEach(r => { if (r.mode !== 'manual' && total >= r.min && r.min > 0 && (!best || r.min > best.min)) best = r; });
        }
        return best ? { name: best.name, icon: best.icon, color: best.color, count: best.count, total, manual: best.mode === 'manual',
            badgeColor: best.badgeColor || '', badgeFx: best.badgeFx || 'none', style: best.style || '', showName: st.ranksShowName !== false } : null;
    }
    const manualCache = new WeakMap();
    function manualUsers(r) {
        let c = manualCache.get(r);
        if (!c || c.src !== r.users) { c = { src: r.users, set: new Set(String(r.users || '').split(/\n+/).map(nickKey).filter(Boolean)) }; manualCache.set(r, c); }
        return c.set;
    }
    // Dar o quitar un rango "a mano" a una persona
    function setManualRank(nick, rankIdx, test) {
        const key = nickKey(nick), name = String(nick || '').trim().replace(/^@+/, '');
        if (!key) return;
        if (test) {
            if ((state.settings.ranks || [])[rankIdx]) testBox.ranks.set(key, rankIdx); else testBox.ranks.delete(key);
            saveTestBox(); testRankCache.key = '';
            return;
        }
        (state.settings.ranks || []).forEach((r, i) => {
            if (r.mode !== 'manual') return;
            const lines = String(r.users || '').split(/\n+/).map(x => x.trim()).filter(x => x && nickKey(x) !== key);
            if (i === rankIdx) lines.push(name);
            r.users = lines.join('\n');
        });
        persistSettings();
    }
    function rankNameHTML(r, part) {
        const bg = HEX_RE.test(r.badgeColor || '') ? r.badgeColor : '';
        let vars = bg ? `--badge-bg:${bg};--badge-ink:${inkFor(bg)}` : '';
        let fx = '';
        if (part) { fx = ` bfx bfx-${part.fx}`; vars += (vars ? ';' : '') + partVars(part); }
        else if (RANK_FX.includes(r.badgeFx) && r.badgeFx !== 'none') fx = ` rank-fx-${r.badgeFx}`; // rangos de antes de los estilos
        return `<span class="rank-name${bg ? ' has-bg' : ''}${fx}"${vars ? ` style="${vars}"` : ''}>${escapeHTML(r.name)}</span>`;
    }
    function rankBadgeHTML(r, part) {
        if (!r) return '';
        const icons = iconHTML(r.icon, r.count);
        const days = parseInt(state.settings.ranksDays) || 30;
        const tip = r.manual ? `${r.name} · rango dado a mano` : `${r.name} · ${formatMoney(Math.round(r.total), 'LOCAL')} en ${days} días`;
        return `<span class="rank-badge" style="--rank-color:${r.color}" title="${escapeHTML(tip)}">${icons}${r.showName ? rankNameHTML(r, part) : ''}</span>`;
    }

    // ¿Esta donación llega al monto del sonido especial? (en pesos; dólares, Bits y KICKs necesitan la cotización)
    function isBigDonation(d) {
        const st = state.settings;
        if (!d || !st.bigSoundEnabled) return false;
        const min = parseFloat(st.bigSoundMin) || 0;
        if (min <= 0) return false;
        const ars = toARS(d);
        return ars !== null && ars >= min;
    }
    function playDonationSound(tier, donation) {
        if (!state.soundEnabled) return;
        try {
            const st = state.settings;
            if (isBigDonation(donation)) {
                playSoundChoice(st.bigSoundChoice || 'fanfarria', tier, st.bigSoundVolume ?? st.soundVolume ?? 0.8, st.bigSoundFileVer || 0, 'alertSoundBig', st.bigSoundMaxSecs ?? 0);
                return;
            }
            playSoundChoice(st.soundChoice || 'campana', tier, st.soundVolume ?? 0.8, st.soundFileVer || 0, 'alertSound', st.soundMaxSecs ?? 3);
        } catch (e) {
            console.warn('Audio playback blocked or error:', e);
        }
    }

    // --- Text-To-Speech (TTS) Engine ---
    let availableVoices = [];

    function loadVoices() {
        if (!('speechSynthesis' in window)) return;
        availableVoices = window.speechSynthesis.getVoices();
        
        const best = rankSpanishVoices(availableVoices)[0];
        state.selectedVoice = best || availableVoices[0] || null;
    }

    // Ordena las voces en español de mejor a peor para Chrome:
    // primero las de Google (más naturales que las de Windows), luego por acento:
    // Argentina > Latinoamérica/EE.UU. > México > resto > España
    const UI_EN = window.SD_LANG === 'en';
    const T = (txt) => (window.SDi18n ? window.SDi18n.t(txt) : txt);
    function voiceScore(v) {
        const lang = (v.lang || '').toLowerCase().replace('_', '-');
        const name = (v.name || '').toLowerCase();
        if (UI_EN) {
            // En inglés: voces en inglés, primero las de Google / naturales
            if (!lang.startsWith('en') && !name.includes('english')) return -1;
            let sc = 0;
            if (name.includes('google')) sc += 100;
            if (name.includes('natural') || name.includes('online')) sc += 80;
            if (lang === 'en-us') sc += 30; else if (lang === 'en-gb') sc += 20; else sc += 10;
            if (v.localService === false) sc += 5;
            return sc;
        }
        if (!lang.startsWith('es') && !name.includes('spanish') && !name.includes('español')) return -1;
        let score = 0;
        if (name.includes('google')) score += 100;
        if (name.includes('natural') || name.includes('online')) score += 80;
        if (lang === 'es-ar') score += 40;
        else if (lang === 'es-419' || lang === 'es-us') score += 30;
        else if (lang === 'es-mx') score += 25;
        else if (lang === 'es-es') score += 5;
        else score += 15;
        if (v.localService === false) score += 5; // voces "de red" suelen sonar mejor
        return score;
    }

    function rankSpanishVoices(voices) {
        return (voices || [])
            .map(v => ({ v, score: voiceScore(v) }))
            .filter(x => x.score >= 0)
            .sort((a, b) => b.score - a.score)
            .map(x => x.v);
    }

    // Chrome corta las lecturas largas (~15 segundos) con las voces de Google.
    // Se divide el texto en frases cortas que se leen una detrás de otra.
    function splitForSpeech(text, maxLen = 160) {
        // Corta solo donde termina una frase (signo seguido de espacio), así "youtube.com" no se parte
        const parts = String(text).split(/(?<=[.!?;:])\s+/);
        const chunks = [];
        let current = '';
        parts.forEach(part => {
            part = part.trim();
            if (!part) return;
            if (part.length > maxLen) {
                // frase muy larga: cortar por comas o espacios
                part.split(/(?<=,)\s+|\s+/).forEach(word => {
                    if ((current + ' ' + word).trim().length > maxLen) { if (current) chunks.push(current.trim()); current = word; }
                    else current = (current + ' ' + word).trim();
                });
                return;
            }
            if ((current + ' ' + part).trim().length > maxLen) { if (current) chunks.push(current.trim()); current = part; }
            else current = (current + ' ' + part).trim();
        });
        if (current.trim()) chunks.push(current.trim());
        return chunks.length ? chunks : [String(text)];
    }

    if ('speechSynthesis' in window) {
        loadVoices();
        window.speechSynthesis.onvoiceschanged = loadVoices;
    }

    // force = leer aunque la voz automática esté apagada o el monto sea menor al mínimo
    // interrupt = cortar lo que se esté leyendo (lecturas manuales). Las automáticas se encolan.
    const HAS_WEB_TTS = 'speechSynthesis' in window;
    function speakDonation(donation, force = false, interrupt = false) {
        if (!HAS_WEB_TTS && !DESKTOP_TTS) return;
        if (!force) {
            if (!state.ttsEnabled) return;
            if (belowMin(donation, state.settings.minTts)) return;
            // Las donaciones de prueba no se acumulan: si la voz todavía está leyendo, esta se saltea
            if (donation.isTest && ttsBusy()) return;
        }

        try {
            if (interrupt) stopAllSpeech();

            const amountText = isForeignCurrency(donation)
                ? donation.formattedAmount
                : `${Math.round(donation.amount)} pesos`;
            const who = censorText(cleanDonorText(donation.nick), 'tts');
            let said = spokenMessage(censorText(cleanDonorText(donation.message), 'tts'));
            if (!force) {
                // Lectura automática: hasta ~300 letras por donación (el mensaje completo se sigue viendo en pantalla)
                if (said.length > 300) { const cut = said.slice(0, 300); said = cut.slice(0, Math.max(cut.lastIndexOf(' '), 200)) + '…'; }
                // Lluvia de donaciones: con más de ~3 minutos de voz esperando, esta no se lee (se ve igual en pantalla)
                if (queuedSpeechChars() > 2500) { console.warn('[voz] demasiadas lecturas en cola: esta se saltea'); return; }
            }
            const text = UI_EN ? `${who} sent ${amountText}. ${said}` : `${who} ha enviado ${amountText}. ${said}`;
            speakText(text, false);
        } catch (e) {
            console.warn('TTS speech blocked:', e);
        }
    }

    // Cantidad de frases en cola para leer (para no acumular lecturas de prueba)
    var speechPending = 0;
    var speechQueue = [];        // frases que todavía no terminaron de leerse
    var lastSpeechProgress = 0;  // última vez que la voz arrancó o terminó una frase
    function stopAllSpeech() {
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
        stopLocalSpeech();
        speechPending = 0;
        speechQueue = [];
    }
    // Vigilante: Chrome a veces deja la voz trabada (por ejemplo después de unos 15 segundos seguidos de lectura,
    // o cuando la ventana queda detrás de otra como la de OBS). Si pasa, se destraba y se sigue leyendo lo pendiente.
    setInterval(() => {
        if (!('speechSynthesis' in window)) return;
        const syn = window.speechSynthesis;
        // Mantener viva la voz en lecturas largas (truco conocido para las voces "Google")
        if (syn.speaking && !syn.paused && speechQueue.length && speechQueue[0].network) { try { syn.pause(); syn.resume(); } catch (e) {} }
        if (!speechPending) return;
        const head = speechQueue[0];
        const limit = head ? Math.max(12000, 4000 + head.text.length * 110 / clampNum(state.settings.voiceRate, 0.5, 2, 1)) : 12000;
        if (Date.now() - lastSpeechProgress < limit) return;
        console.warn('[voz] trabada: se reinicia y se sigue con lo pendiente');
        const pending = speechQueue.slice(head && head.started ? 1 : 0).map(q => q.text);
        syn.cancel();
        speechPending = 0; speechQueue = [];
        lastSpeechProgress = Date.now();
        if (pending.length) setTimeout(() => speakWeb(pending.join(' '), currentVoiceName()), 300);
    }, 3000);
    // Cuánto texto queda por leer (voz del navegador y voz Daniela)
    function queuedSpeechChars() {
        let n = 0;
        try { speechQueue.forEach(q => { n += String(q.text || '').length; }); } catch (e) {}
        try { localQueue.forEach(q => { if (q.gen === localGen) n += String(q.text || '').length; }); } catch (e) {}
        return n;
    }
    function ttsBusy() {
        return speechPending > 0 || !!localPlaying || ('speechSynthesis' in window && window.speechSynthesis.speaking);
    }

    // --- Voces incluidas en el programa de escritorio (Piper, funcionan sin internet) ---
    // Versión 2: la voz argentina Daniela (Piper) se baja una vez desde Opciones → Voz y corre en la PC
    let vozReady = false;
    try { vozReady = localStorage.getItem('sd_voz_ok') === '1'; } catch (e) {}
    const DANIELA = { id: 'daniela', label: 'Daniela — Argentina (sin internet)' };
    var DESKTOP_TTS = window.desktopTTS || (TAURI ? {
        voices: () => vozReady ? [DANIELA] : [],
        synth: (id, text, lengthScale) => TAURI.core.invoke('voz_synth', { text, lengthScale })
    } : null);
    var LOCAL_VOICES = DESKTOP_TTS ? (DESKTOP_TTS.voices() || []) : [];
    var localQueue = [], localPlaying = null, localGen = 0, localBroken = false, localSlow = 0;
    function refreshLocalVoices() { LOCAL_VOICES = DESKTOP_TTS ? (DESKTOP_TTS.voices() || []) : []; }

    function isLocalVoice(name) { return !!DESKTOP_TTS && /^local:/.test(name || ''); }
    // Voz a usar: la elegida, o en el programa de escritorio la primera incluida (Daniela)
    function currentVoiceName() {
        const n = state.settings.voiceName || '';
        if (n && isLocalVoice(n) && !LOCAL_VOICES.some(v => 'local:' + v.id === n)) return LOCAL_VOICES.length ? 'local:' + LOCAL_VOICES[0].id : '';
        if (!n && LOCAL_VOICES.length && !TAURI) return 'local:' + LOCAL_VOICES[0].id; // en la versión 2 Daniela se elige a mano
        return n;
    }

    function speakLocal(text, voiceId) {
        const rate = clampNum(state.settings.voiceRate, 0.5, 2, 1);
        const pitch = clampNum(state.settings.voicePitch, 0.5, 1.5, 1);
        const volume = clampNum(state.settings.voiceVolume, 0, 1, 1);
        // El tono se logra acelerando/frenando el audio; la velocidad se compensa al generar la voz
        const lengthScale = Math.min(2.5, Math.max(0.4, pitch / rate));
        splitForSpeech(text, 260).forEach(chunk => {
            speechPending++;
            const t0 = performance.now();
            const item = { gen: localGen, pitch, volume, text: chunk, t0 };
            item.audioPromise = Promise.resolve(DESKTOP_TTS.synth(voiceId, chunk, lengthScale)).then(buf => { item.ms = performance.now() - t0; return buf; });
            localQueue.push(item);
        });
        pumpLocalSpeech();
    }

    function pumpLocalSpeech() {
        if (localPlaying || !localQueue.length) return;
        const item = localQueue.shift();
        localPlaying = item;
        const done = () => {
            if (item.done) return;
            item.done = true;
            if (item.gen === localGen) speechPending = Math.max(0, speechPending - 1);
            if (localPlaying === item) localPlaying = null;
            pumpLocalSpeech();
        };
        // Si la PC tarda demasiado en armar la frase, esa se lee con la voz de Windows
        const waitLimit = Math.max(6000, item.text.length * 90);
        const timeout = new Promise((res, rej) => setTimeout(() => rej(Object.assign(new Error('lenta'), { slow: true })), Math.max(1500, waitLimit - (performance.now() - item.t0))));
        Promise.race([item.audioPromise, timeout]).then(buf => {
            if (item.gen !== localGen || !buf) return done();
            if (TAURI && buf.byteLength > 44) {
                // Cuánto tarda en armar la voz comparado con lo que dura: si tarda más de lo que habla, la PC no da abasto
                const secs = (buf.byteLength - 44) / (22050 * 2);
                if (item.ms > 2500 && item.ms / 1000 > secs * 1.15) noteSlowVoice(); else localSlow = Math.max(0, localSlow - 1);
            }
            const url = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
            const a = new Audio(url);
            a.volume = item.volume;
            a.preservesPitch = false;
            a.playbackRate = item.pitch;
            item.audio = a;
            a.onended = a.onerror = () => { URL.revokeObjectURL(url); done(); };
            a.play().catch(done);
        }).catch(err => {
            if (err && err.slow) {
                // Se lee esta frase y lo que queda con la voz de Windows, sin esperar más
                noteSlowVoice();
                if (item.gen === localGen) {
                    const pend = localQueue.splice(0).map(q => q.text);
                    speechPending = Math.max(0, speechPending - pend.length);
                    speakWeb([item.text].concat(pend).join(' '));
                }
                done();
                localGen++; // lo que Piper termine después ya no se lee
                return;
            }
            console.warn('Voz incluida: error', err);
            // Si la voz incluida falla, se avisa una vez y se sigue con una voz de Windows
            if (!localBroken && item.gen === localGen) {
                localBroken = true;
                const why = String(err && err.message || err).replace(/^Error invoking remote method 'tts-synth': (Error: )?/, '');
                showToast('⚠️ La voz Daniela no pudo arrancar, se usa una voz de Windows. Detalle: ' + escapeHTML(why).slice(0, 220), 'warning');
            }
            if (item.gen === localGen) {
                const pend = localQueue.splice(0).map(q => q.text);
                speechPending = Math.max(0, speechPending - pend.length);
                speakWeb([item.text].concat(pend).join(' '));
            }
            done();
        });
    }

    // Dos lecturas lentas seguidas: se vuelve a la voz de Windows (se puede volver a elegir Daniela en Opciones → Voz)
    function noteSlowVoice() {
        localSlow++;
        if (localSlow < 2 || localBroken) return;
        localBroken = true;
        if (TAURI && isLocalVoice(state.settings.voiceName)) { state.settings.voiceName = ''; persistSettings(); }
        showToast('Tu PC tarda en armar la voz Daniela, así que sigo con la voz de Windows. Si querés, volvé a elegirla en Opciones → Voz.', 'warning');
    }

    function stopLocalSpeech() {
        localGen++;
        localQueue = [];
        if (localPlaying) {
            try { if (localPlaying.audio) localPlaying.audio.pause(); } catch (e) {}
            localPlaying.done = true;
            localPlaying = null;
        }
    }

    // Lee un texto cualquiera con la voz y los ajustes elegidos
    function speakText(text, interrupt = true) {
        if (!HAS_WEB_TTS && !DESKTOP_TTS) return;
        try {
            if (interrupt) stopAllSpeech();
            const vname = currentVoiceName();
            if (isLocalVoice(vname) && !localBroken && !state.settings.lite) {
                speakLocal(text, vname.slice(6));
                return;
            }
            speakWeb(text, isLocalVoice(vname) ? '' : vname);
        } catch (e) {
            console.warn('TTS speech blocked:', e);
        }
    }

    // Lectura con las voces del navegador / de Windows
    function speakWeb(text, vname) {
        try {
            const voice = getVoiceByName(vname) || state.selectedVoice;
            if (!speechPending) lastSpeechProgress = Date.now();
            splitForSpeech(text).forEach(chunk => {
                const utterance = new SpeechSynthesisUtterance(chunk);
                const entry = { text: chunk, started: false, network: !!(voice && voice.localService === false) };
                speechPending++;
                speechQueue.push(entry);
                utterance.onstart = () => { entry.started = true; lastSpeechProgress = Date.now(); };
                utterance.onend = utterance.onerror = () => {
                    speechPending = Math.max(0, speechPending - 1);
                    const k = speechQueue.indexOf(entry); if (k >= 0) speechQueue.splice(k, 1);
                    lastSpeechProgress = Date.now();
                };
                if (voice) {
                    utterance.voice = voice;
                    utterance.lang = voice.lang;
                } else {
                    utterance.lang = UI_EN ? 'en-US' : 'es-AR';
                }
                utterance.rate = clampNum(state.settings.voiceRate, 0.5, 2, 1);
                utterance.pitch = clampNum(state.settings.voicePitch, 0.5, 1.5, 1);
                utterance.volume = clampNum(state.settings.voiceVolume, 0, 1, 1);
                window.speechSynthesis.speak(utterance);
            });
            // Chrome a veces deja la voz "pausada" después de un rato: la reactivamos
            if (window.speechSynthesis.paused) window.speechSynthesis.resume();
        } catch (e) {
            console.warn('TTS speech blocked:', e);
        }
    }

    function clampNum(v, min, max, def) {
        const n = parseFloat(v);
        if (isNaN(n)) return def;
        return Math.min(max, Math.max(min, n));
    }

    function getVoiceByName(name) {
        if (!name || !('speechSynthesis' in window)) return null;
        return window.speechSynthesis.getVoices().find(v => v.name === name) || null;
    }

    // --- Tier Calculation Helpers (YouTube & Ceneka) ---
    function isForeignCurrency(d) {
        return !!(d && d.currency && String(d.currency).toUpperCase() !== localCurrency());
    }

    // ==========================================================================
    // MONEDA Y COTIZACIONES (automáticas, de varias fuentes, con respaldo)
    // ==========================================================================
    const FX_COUNTRIES = [
        ['AR', 'Argentina', 'ARS'], ['BO', 'Bolivia', 'BOB'], ['CL', 'Chile', 'CLP'], ['CO', 'Colombia', 'COP'], ['CR', 'Costa Rica', 'CRC'],
        ['EC', 'Ecuador', 'USD'], ['SV', 'El Salvador', 'USD'], ['ES', 'España', 'EUR'], ['US', 'Estados Unidos', 'USD'], ['GT', 'Guatemala', 'GTQ'],
        ['HN', 'Honduras', 'HNL'], ['MX', 'México', 'MXN'], ['NI', 'Nicaragua', 'NIO'], ['PA', 'Panamá', 'USD'], ['PY', 'Paraguay', 'PYG'],
        ['PE', 'Perú', 'PEN'], ['PR', 'Puerto Rico', 'USD'], ['DO', 'República Dominicana', 'DOP'], ['UY', 'Uruguay', 'UYU'], ['VE', 'Venezuela', 'VES'],
        ['BR', 'Brasil', 'BRL'], ['CA', 'Canadá', 'CAD'], ['GB', 'Reino Unido', 'GBP'], ['EU', 'Otro país con euro', 'EUR']
    ];
    const AR_TYPES = ['oficial', 'bolsa', 'blue', 'mayorista', 'tarjeta'];
    function detectCountry() {
        // Primero la zona horaria de Windows (más confiable que el idioma: hay quien usa Windows en inglés)
        try {
            const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
            const TZ = { 'America/Argentina': 'AR', 'America/Buenos_Aires': 'AR', 'America/Cordoba': 'AR', 'America/Mendoza': 'AR', 'America/Mexico_City': 'MX', 'America/Monterrey': 'MX', 'America/Tijuana': 'MX', 'America/Cancun': 'MX', 'America/Merida': 'MX', 'America/Chihuahua': 'MX',
                'America/Santiago': 'CL', 'America/Bogota': 'CO', 'America/Lima': 'PE', 'America/Montevideo': 'UY', 'America/Asuncion': 'PY', 'America/La_Paz': 'BO', 'America/Caracas': 'VE', 'America/Guayaquil': 'EC', 'America/Costa_Rica': 'CR',
                'America/El_Salvador': 'SV', 'America/Guatemala': 'GT', 'America/Tegucigalpa': 'HN', 'America/Managua': 'NI', 'America/Panama': 'PA', 'America/Puerto_Rico': 'PR', 'America/Santo_Domingo': 'DO', 'Europe/Madrid': 'ES', 'Atlantic/Canary': 'ES', 'Europe/London': 'GB', 'America/Sao_Paulo': 'BR' };
            const k = Object.keys(TZ).find(z => tz === z || tz.startsWith(z + '/'));
            if (k) return TZ[k];
        } catch (e) {}
        const langs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || '']).map(String);
        for (const l of langs) { const m = /[-_]([A-Za-z]{2})$/.exec(l); if (m && FX_COUNTRIES.some(c => c[0] === m[1].toUpperCase())) return m[1].toUpperCase(); }
        return 'AR';
    }
    function fxCountry() { const c = state.settings.fxCountry; return FX_COUNTRIES.some(x => x[0] === c) ? c : detectCountry(); }
    function localCurrency() { return (FX_COUNTRIES.find(x => x[0] === fxCountry()) || FX_COUNTRIES[0])[2]; }
    let fxData = { rates: null, ratesSrc: '', ratesAt: 0, ars: null, arsSrc: '', arsAt: 0 };
    try { const c = JSON.parse(localStorage.getItem('sd_fx') || 'null'); if (c && typeof c === 'object') fxData = Object.assign(fxData, c); } catch (e) {}
    // Unidades de tu moneda por US$1 (0 = no se sabe)
    function ratePerUsd() {
        const st = state.settings, cur = localCurrency(), manual = parseFloat(st.usdRate) || 0;
        if (cur === 'USD') return 1;
        if (st.fxMode === 'manual') return manual;
        if (cur === 'ARS' && fxData.ars) {
            const t = AR_TYPES.includes(st.fxArType) ? st.fxArType : 'oficial';
            const v = fxData.ars[t] || fxData.ars.oficial;
            if (v > 0) return v;
        }
        const g = fxData.rates && fxData.rates[cur];
        return g > 0 ? g : manual;
    }
    // Cuánto vale 1 unidad de otra moneda (EUR, MXN…) en dólares (null = no se sabe)
    function usdPerUnit(cur) {
        cur = String(cur || '').toUpperCase();
        if (cur === 'USD') return 1;
        if (cur === localCurrency()) { const r = ratePerUsd(); return r > 0 ? 1 / r : null; }
        const g = fxData.rates && fxData.rates[cur];
        return g > 0 ? 1 / g : null;
    }
    function fxFetch(url, ms) {
        const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const t = setTimeout(() => { try { ctl && ctl.abort(); } catch (e) {} }, ms || 8000);
        return fetch(url, { signal: ctl ? ctl.signal : undefined, cache: 'no-store' }).then(r => { clearTimeout(t); if (!r.ok) throw new Error(r.status); return r.json(); });
    }
    const num = v => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : 0; };
    // Todas las monedas contra el dólar: tres fuentes, la primera que conteste
    const RATE_SOURCES = [
        ['ExchangeRate-API', () => fxFetch('https://open.er-api.com/v6/latest/USD').then(j => j && j.rates)],
        ['Currency API (jsDelivr)', () => fxFetch('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json').then(j => j && j.usd)],
        ['Currency API (espejo)', () => fxFetch('https://latest.currency-api.pages.dev/v1/currencies/usd.min.json').then(j => j && j.usd)]
    ];
    // Argentina: los distintos dólares (precio de venta)
    const AR_SOURCES = [
        ['DolarAPI', () => fxFetch('https://dolarapi.com/v1/dolares').then(list => { const o = {}; (list || []).forEach(x => { if (AR_TYPES.includes(x.casa)) o[x.casa] = num(x.venta); }); return o; })],
        ['CriptoYa', () => fxFetch('https://criptoya.com/api/dolar').then(j => ({ oficial: num(j.oficial && (j.oficial.ask || j.oficial.price)), bolsa: num(j.mep && j.mep.al30 && j.mep.al30.ci && j.mep.al30.ci.price), blue: num(j.blue && j.blue.ask), mayorista: num(j.mayorista && j.mayorista.price), tarjeta: num(j.tarjeta && j.tarjeta.price) }))],
        ['Bluelytics', () => fxFetch('https://api.bluelytics.com.ar/v2/latest').then(j => ({ oficial: num(j.oficial && j.oficial.value_sell), blue: num(j.blue && j.blue.value_sell) }))],
        ['BCRA', () => fxFetch('https://api.bcra.gob.ar/estadisticascambiarias/v1.0/Cotizaciones/USD').then(j => { const v = num(j && j.results && j.results[0] && j.results[0].detalle && j.results[0].detalle[0] && j.results[0].detalle[0].tipoCotizacion); return { oficial: v, mayorista: v }; })]
    ];
    async function firstOk(list, ok) {
        for (const [name, fn] of list) { try { const v = await fn(); if (ok(v)) return [name, v]; } catch (e) {} }
        return null;
    }
    let fxBusy = false;
    async function refreshFx(force) {
        if (fxBusy) return;
        const fresh = (t) => Date.now() - (t || 0) < 55 * 60000;
        const needAr = localCurrency() === 'ARS';
        if (!force && fresh(fxData.ratesAt) && (!needAr || fresh(fxData.arsAt))) return;
        fxBusy = true; updateFxStatus();
        const before = ratePerUsd();
        const g = await firstOk(RATE_SOURCES, v => v && typeof v === 'object' && num(v.ARS || v.ars) > 0);
        if (g) {
            const r = {}; Object.keys(g[1]).forEach(k => { const v = num(g[1][k]); if (v && /^[a-z]{3}$/i.test(k)) r[k.toUpperCase()] = v; });
            fxData.rates = r; fxData.ratesSrc = g[0]; fxData.ratesAt = Date.now();
        }
        if (needAr) {
            const a = await firstOk(AR_SOURCES, v => v && num(v.oficial) > 0);
            if (a) { fxData.ars = Object.assign({}, fxData.ars || {}, Object.fromEntries(Object.entries(a[1]).filter(([, v]) => v > 0))); fxData.arsSrc = a[0]; fxData.arsAt = Date.now(); }
        }
        fxBusy = false;
        try { localStorage.setItem('sd_fx', JSON.stringify(fxData)); } catch (e) {}
        updateFxStatus();
        if (Math.abs(ratePerUsd() - before) > 1e-9) onRatesChanged();
    }
    // Muestra/oculta filas según país y modo (en el formulario)
    function fxRows() {
        const ar = $('cfg-fx-country') && $('cfg-fx-country').value === 'AR';
        const manual = $('cfg-fx-mode') && $('cfg-fx-mode').value === 'manual';
        const usd = (FX_COUNTRIES.find(c => c[0] === ($('cfg-fx-country') || {}).value) || [])[2] === 'USD';
        if ($('fx-ar-row')) $('fx-ar-row').classList.toggle('hidden', !ar || manual || usd);
        if ($('fx-manual-row')) $('fx-manual-row').classList.toggle('fx-dim', !manual);
        if ($('cfg-fx-mode')) $('cfg-fx-mode').closest('.form-group').classList.toggle('hidden', usd);
        if ($('fx-manual-row')) $('fx-manual-row').classList.toggle('hidden', usd);
    }
    // El símbolo de tu moneda al lado de los montos ($, €, S/…)
    function applyCurSymbols() {
        let sym = '$';
        try { sym = new Intl.NumberFormat('es-AR', { style: 'currency', currency: localCurrency(), currencyDisplay: 'narrowSymbol' }).formatToParts(1).find(p => p.type === 'currency').value; } catch (e) {}
        document.querySelectorAll('.min-card-input > span').forEach(el => { el.textContent = sym; });
    }
    function onRatesChanged() {
        try { rankCache.key = ''; testRankCache.key = ''; } catch (e) {}
        try { render(); forceGoalSync(); } catch (e) {}
    }
    function fmtRate(v) { return v >= 100 ? Math.round(v).toLocaleString('es-AR') : (Math.round(v * 100) / 100).toLocaleString('es-AR'); }
    function updateFxStatus() {
        const el = document.getElementById('fx-status'); if (!el) return;
        const cur = localCurrency(), r = ratePerUsd();
        const auto = state.settings.fxMode !== 'manual';
        const src = cur === 'ARS' && fxData.ars ? fxData.arsSrc : fxData.ratesSrc;
        const at = cur === 'ARS' && fxData.ars ? fxData.arsAt : fxData.ratesAt;
        if (cur === 'USD') { el.innerHTML = '<i class="fa-solid fa-circle-check"></i> Tu moneda es el dólar: no hace falta cotización.'; el.className = 'fx-status ok'; return; }
        if (fxBusy) { el.innerHTML = '<i class="fa-solid fa-rotate fa-spin"></i> Buscando la cotización…'; el.className = 'fx-status'; return; }
        if (r > 0) {
            el.innerHTML = `<i class="fa-solid fa-circle-check"></i> US$1 = ${escapeHTML(formatARS(r, true))}` + (auto && src ? ` · ${escapeHTML(src)}, ${new Date(at).toLocaleString([], { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}` : auto ? '' : ' (a mano)');
            el.className = 'fx-status ok';
        } else {
            el.innerHTML = auto ? '<i class="fa-solid fa-triangle-exclamation"></i> No se pudo conseguir la cotización (¿sin internet?). Se vuelve a intentar sola; mientras tanto podés ponerla a mano.' : '<i class="fa-solid fa-triangle-exclamation"></i> Escribí la cotización para pasar los dólares a tu moneda.';
            el.className = 'fx-status warn';
        }
    }

    // --- Plataformas soportadas ---
    const PLATFORMS = {
        ceneka:  { label: 'Ceneka',  icon: 'fa-solid fa-mug-hot',     color: 'var(--ceneka-purple)', column: 'Donaciones Ceneka',      unit: 'donaciones' },
        youtube: { label: 'YouTube', icon: 'fa-brands fa-youtube',    color: 'var(--youtube-red)',   column: 'Super Chats de YouTube', unit: 'Super Chats' },
        twitch:  { label: 'Twitch',  icon: 'fa-brands fa-twitch',     color: 'var(--twitch-purple)', column: 'Bits de Twitch',         unit: 'Bits' },
        kick:    { label: 'Kick',    icon: 'fa-solid fa-bolt',        color: 'var(--kick-green)',    column: 'KICKs de Kick',          unit: 'KICKs' }
    };
    const PLATFORM_KEYS = Object.keys(PLATFORMS);
    function platformKey(p) { return PLATFORMS[p] ? p : 'ceneka'; }
    function platformInfo(p) { return PLATFORMS[platformKey(p)]; }
    // Plataforma de un canal de StreamElements: la elegida a mano, la detectada o la que sugiere el nombre
    function guessPlatformFromLabel(label) {
        const l = String(label || '').toLowerCase();
        if (/you ?tube|\byt\b/.test(l)) return 'youtube';
        if (/twitch/.test(l)) return 'twitch';
        if (/kick/.test(l)) return 'kick';
        return '';
    }
    function channelPlatform(ch) {
        if (!ch) return '';
        if (ch.platform && ch.platform !== 'auto') return ch.platform === 'none' ? '' : ch.platform;
        return ch.detected || guessPlatformFromLabel(ch.label);
    }

    // Plataformas con una conexión agregada y funcionando (canal con token y sin error).
    // Ceneka cuenta si hay cualquier conexión, porque sus donaciones llegan por el canal vinculado.
    function linkedPlatforms() {
        const set = new Set();
        let configured = false;
        (state.settings.seChannels || []).forEach((ch, i) => {
            const token = String(ch.token || '').trim();
            if (!token) return;
            configured = true;
            const conn = (typeof seConns !== 'undefined' ? seConns : []).find(c => c.index === i && c.token === token);
            if (conn && conn.status === 'error') return;
            set.add('ceneka');
            const p = channelPlatform(ch);
            if (p) set.add(p);
        });
        if ((state.settings.slToken || '').trim()) {
            configured = true;
            if (state.streamlabs.status !== 'error') {
                set.add('ceneka');
                (state.settings.slPlatforms || []).forEach(p => set.add(p));
            }
        }
        return { set, configured };
    }

    // Plataformas que se muestran (feed, columnas, estadísticas y OBS).
    // Sin ninguna conexión cargada se muestran todas, para no dejar la app vacía.
    function visiblePlatforms() {
        const { set, configured } = linkedPlatforms();
        if (!configured) return PLATFORM_KEYS.slice();
        // Las pruebas siempre se ven (simulador / donaciones de prueba)
        state.donations.forEach(d => { if (d.isTest) set.add(platformKey(d.platform)); });
        return PLATFORM_KEYS.filter(k => set.has(k));
    }
    function isVisiblePlatform(p) { return visiblePlatforms().includes(platformKey(p)); }

    // Plataformas "en uso" para las estadísticas y las pruebas
    function activePlatforms() {
        return visiblePlatforms();
    }

    // Cuando cambian las conexiones, se rearma lo que depende de las plataformas
    var lastVisibleKey = '';
    function refreshPlatformVisibility() {
        const key = visiblePlatforms().join(',');
        if (key === lastVisibleKey) return;
        lastVisibleKey = key;
        if (typeof buildPlatformUI === 'function' && typeof statsPlatformsKey !== 'undefined') {
            try { buildPlatformUI(); } catch (e) {}
        }
        if (typeof sendObsStyle === 'function') { try { sendObsStyle(); } catch (e) {} }
    }
    // Para pruebas y simulador: las plataformas en uso, o todas si todavía no hay ninguna
    function testPlatforms() {
        const a = activePlatforms();
        return a.length ? a : PLATFORM_KEYS.slice();
    }

    // Valor en dólares de una donación (null si no se puede calcular)
    function toUSD(d) {
        const amount = parseFloat(d.amount) || 0;
        const cur = String(d.currency || 'ARS').toUpperCase();
        if (cur === 'USD') return amount;
        if (cur === 'BITS') return amount * 0.01; // 1 Bit = US$0,01 para el streamer
        if (cur === 'KICKS') return amount * (parseFloat(state.settings.kickUsd) || 0);
        if (cur === localCurrency()) return null; // tu moneda no se pasa a dólares para sumar
        const u = usdPerUnit(cur);
        return u !== null ? amount * u : null;
    }

    // Valor en pesos de una donación. Devuelve null si está en otra moneda y no hay cotización cargada.
    function toARS(d) {
        if (!d) return 0;
        const amount = parseFloat(d.amount) || 0;
        if (!isForeignCurrency(d)) return amount;
        const rate = ratePerUsd();
        const usd = toUSD(d);
        if (usd !== null && rate > 0) return usd * rate;
        return null;
    }

    // Color (tier) de la tarjeta según plataforma y monto
    function tierFor(platform, amount, currency) {
        const d = { amount, currency: currency || 'ARS' };
        const ars = toARS(d);
        if (platformKey(platform) === 'ceneka') {
            if (ars !== null) return calculateCenekaTier(ars);
            const usd = toUSD(d);
            return calculateCenekaTier(usd !== null ? usd * 1000 : amount);
        }
        if (ars !== null) return calculateSuperchatTier(ars);
        const usd = toUSD(d);
        return calculateForeignSuperchatTier(usd !== null ? usd : amount);
    }

    // true si la donación está por debajo de un mínimo en pesos (las que no se pueden convertir nunca quedan por debajo)
    function belowMin(d, min) {
        if (!min || min <= 0) return false;
        const v = toARS(d);
        return v !== null && v < min;
    }

    // Un monto en tu moneda (pesos argentinos: $1.234)
    function formatARS(n, decimals) {
        const cur = localCurrency();
        if (cur === 'ARS') return '$' + (decimals && n < 100 ? (Math.round((n || 0) * 100) / 100) : Math.round(n || 0)).toLocaleString('es-AR');
        const dec = decimals || ['USD', 'EUR', 'GBP', 'CAD', 'PEN', 'BRL'].includes(cur) && Math.abs(n) < 100 ? 2 : 0;
        try { return new Intl.NumberFormat('es-AR', { style: 'currency', currency: cur, currencyDisplay: 'narrowSymbol', maximumFractionDigits: dec, minimumFractionDigits: 0 }).format(n || 0); }
        catch (e) { return cur + ' ' + Math.round(n || 0).toLocaleString('es-AR'); }
    }

    function formatMoney(n, currency) {
        const cur = String(currency || 'ARS').toUpperCase();
        if (cur === localCurrency() || (cur === 'LOCAL')) return formatARS(n);
        if (cur === 'ARS') return 'AR$' + Math.round(n || 0).toLocaleString('es-AR');
        if (cur === 'BITS') return Math.round(n || 0).toLocaleString('es-AR') + ' bits';
        if (cur === 'KICKS') return Math.round(n || 0).toLocaleString('es-AR') + ' KICKs';
        const prefix = cur === 'USD' ? 'US$' : cur + ' ';
        return prefix + (Math.round((n || 0) * 100) / 100).toLocaleString('es-AR');
    }

    // Suma una lista separando lo que se puede pasar a pesos de lo que queda en otra moneda
    function summarize(list) {
        const out = { ars: 0, others: {}, count: list.length };
        list.forEach(d => {
            const v = toARS(d);
            if (v !== null) {
                out.ars += v;
            } else {
                const cur = String(d.currency).toUpperCase();
                out.others[cur] = (out.others[cur] || 0) + (parseFloat(d.amount) || 0);
            }
        });
        return out;
    }

    function formatSummary(sum) {
        const parts = [];
        if (sum.ars > 0 || Object.keys(sum.others).length === 0) parts.push(formatARS(sum.ars));
        Object.keys(sum.others).forEach(cur => parts.push(formatMoney(sum.others[cur], cur)));
        return parts.join(' + ');
    }

    // Agrupa por donante y ordena de mayor a menor (en pesos)
    function topDonors(list, limit) {
        const map = new Map();
        list.forEach(d => {
            const key = d.platform + '|' + String(d.nick).toLowerCase();
            if (!map.has(key)) map.set(key, { nick: d.nick, platform: d.platform, items: [] });
            map.get(key).items.push(d);
        });
        return [...map.values()]
            .map(g => ({ ...g, sum: summarize(g.items) }))
            .sort((a, b) => (b.sum.ars - a.sum.ars) || (Object.values(b.sum.others).reduce((x, y) => x + y, 0) - Object.values(a.sum.others).reduce((x, y) => x + y, 0)))
            .slice(0, limit || 5);
    }

    function sortValue(d) {
        const v = toARS(d);
        return v !== null ? v : (parseFloat(d.amount) || 0);
    }

    // Super Chats en moneda extranjera (USD/EUR...): escala de colores en dólares aprox.
    function calculateForeignSuperchatTier(amount) {
        if (amount < 2) return 'tier-blue';
        if (amount < 5) return 'tier-cyan';
        if (amount < 10) return 'tier-green';
        if (amount < 20) return 'tier-yellow';
        if (amount < 50) return 'tier-orange';
        if (amount < 100) return 'tier-magenta';
        return 'tier-red';
    }

    function calculateSuperchatTier(amount) {
        if (amount < 200) return 'tier-blue';
        if (amount < 500) return 'tier-cyan';
        if (amount < 1000) return 'tier-green';
        if (amount < 2500) return 'tier-yellow';
        if (amount < 5000) return 'tier-orange';
        if (amount < 10000) return 'tier-magenta';
        return 'tier-red';
    }

    function calculateCenekaTier(amount) {
        if (amount < 200) return 'tier-cnk-soft';
        if (amount < 500) return 'tier-cnk-purple';
        if (amount < 1000) return 'tier-cnk-indigo';
        if (amount < 2500) return 'tier-cnk-emerald';
        if (amount < 5000) return 'tier-cnk-gold';
        if (amount < 10000) return 'tier-cnk-pink';
        return 'tier-cnk-ruby';
    }

    // --- DOM Selectors ---
    const els = {
        totalAmount: document.getElementById('stat-total-amount'),
        cenekaCount: document.getElementById('stat-ceneka-count'),
        ytCount: document.getElementById('stat-yt-count'),
        topDonor: document.getElementById('stat-top-donor'),
        
        inputSearch: document.getElementById('input-search'),
        selectSort: document.getElementById('select-sort'),
        selectPlatform: document.getElementById('select-platform'),
        inputMinAmount: document.getElementById('input-min-amount'),
        inputDateFrom: document.getElementById('input-date-from'),
        inputDateTo: document.getElementById('input-date-to'),
        
        mainToolbar: document.getElementById('main-toolbar'),
        btnToggleToolbar: document.getElementById('btn-toggle-toolbar'),
        toolbarIcon: document.getElementById('toolbar-icon'),
        
        btnToggleReadView: document.getElementById('btn-toggle-read-view'),
        readViewIcon: document.getElementById('read-view-icon'),
        readViewText: document.getElementById('read-view-text'),
        badgeReadCount: document.getElementById('badge-read-count'),
        
        feedWrapper: document.getElementById('feed-wrapper'),
        colCeneka: document.getElementById('col-ceneka'),
        colYoutube: document.getElementById('col-youtube'),
        colUnified: document.getElementById('col-unified'),
        
        listCeneka: document.getElementById('list-ceneka'),
        listYoutube: document.getElementById('list-youtube'),
        listUnified: document.getElementById('list-unified'),
        
        badgeCeneka: document.getElementById('badge-count-ceneka'),
        badgeYt: document.getElementById('badge-count-yt'),
        badgeUnified: document.getElementById('badge-count-unified'),
        
        btnToggleSound: document.getElementById('btn-toggle-sound'),
        soundIcon: document.getElementById('sound-icon'),
        btnToggleTts: document.getElementById('btn-toggle-tts'),
        ttsIcon: document.getElementById('tts-icon'),
        cfgToggleAmounts: document.getElementById('cfg-toggle-amounts'),
        cfgToggleSim: document.getElementById('cfg-toggle-sim'),
        
        btnMarkAllRead: document.getElementById('btn-mark-all-read'),
        btnMarkCenekaRead: document.getElementById('btn-mark-ceneka-read'),
        btnMarkYtRead: document.getElementById('btn-mark-yt-read'),
        btnMarkUnifiedRead: document.getElementById('btn-mark-unified-read'),
        btnOpenOverlay: document.getElementById('btn-open-overlay'),
        
        btnOpenSettings: document.getElementById('btn-open-settings'),
        btnCloseSettings: document.getElementById('btn-close-settings'),
        modalSettings: document.getElementById('modal-settings'),
        btnSaveSettings: document.getElementById('btn-save-settings'),
        btnResetData: document.getElementById('btn-reset-data'),
        
        // Focus Modal Elements
        modalFocus: document.getElementById('modal-focus'),
        focusCardBody: document.getElementById('focus-card-body'),
        focusAvatar: document.getElementById('focus-avatar'),
        focusNick: document.getElementById('focus-nick'),
        focusPlatformTag: document.getElementById('focus-platform-tag'),
        focusAmount: document.getElementById('focus-amount'),
        focusMessage: document.getElementById('focus-message'),
        btnCloseFocus: document.getElementById('btn-close-focus'),
        btnFocusSpeak: document.getElementById('btn-focus-speak'),
        btnFocusToggleRead: document.getElementById('btn-focus-toggle-read'),

        // Database Modal Elements
        btnOpenDb: document.getElementById('btn-open-db'),
        cfgBtnOpenDb: document.getElementById('cfg-btn-open-db'),
        modalDb: document.getElementById('modal-db'),
        btnCloseDb: document.getElementById('btn-close-db'),
        btnCloseDbFooter: document.getElementById('db-btn-close-footer'),
        dbBtnExport: document.getElementById('db-btn-export'),
        dbBtnImportTrigger: document.getElementById('db-btn-import-trigger'),
        dbFileInput: document.getElementById('db-file-input'),
        dbBtnAddChat: document.getElementById('db-btn-add-chat'),
        dbTabVisual: document.getElementById('db-tab-visual'),
        dbTabJson: document.getElementById('db-tab-json'),
        dbViewVisual: document.getElementById('db-view-visual'),
        dbViewJson: document.getElementById('db-view-json'),
        dbInputSearch: document.getElementById('db-input-search'),
        dbSelectFilterPlatform: document.getElementById('db-select-filter-platform'),
        dbSelectFilterStatus: document.getElementById('db-select-filter-status'),
        dbChatsList: document.getElementById('db-chats-list'),
        dbStatCount: document.getElementById('db-stat-count'),
        dbStatUnread: document.getElementById('db-stat-unread'),
        dbStatRead: document.getElementById('db-stat-read'),
        dbStatTotalMoney: document.getElementById('db-stat-total-money'),
        dbEditForm: document.getElementById('db-edit-form'),
        dbFormTitle: document.getElementById('db-form-title'),
        dbEditId: document.getElementById('db-edit-id'),
        dbEditNick: document.getElementById('db-edit-nick'),
        dbEditAmount: document.getElementById('db-edit-amount'),
        dbEditPlatform: document.getElementById('db-edit-platform'),
        dbEditStatus: document.getElementById('db-edit-status'),
        dbEditMsg: document.getElementById('db-edit-msg'),
        dbBtnSaveForm: document.getElementById('db-btn-save-form'),
        dbBtnCancelForm: document.getElementById('db-btn-cancel-form'),
        dbBtnCancelEdit: document.getElementById('db-btn-cancel-edit'),
        dbJsonTextarea: document.getElementById('db-json-textarea'),
        dbBtnSaveJson: document.getElementById('db-btn-save-json'),
        dbBtnFormatJson: document.getElementById('db-btn-format-json'),
        dbBtnCopyJson: document.getElementById('db-btn-copy-json'),
        dbBtnClearAll: document.getElementById('db-btn-clear-all'),
        dbFooterStatus: document.getElementById('db-footer-status'),

        toastContainer: document.getElementById('toast-container')
    };

    // ==========================================================================
    // INTERFAZ POR PLATAFORMA (columnas, estadísticas, filtros)
    // ==========================================================================
    var platformCols = {};
    var statsPlatformsKey = '';
    var platformStatEls = {};

    function buildPlatformUI(skipRender) {
        const en = activePlatforms();

        // Columnas
        const colWrap = document.getElementById('platform-columns');
        if (colWrap) {
            colWrap.innerHTML = '';
            platformCols = {};
            PLATFORM_KEYS.forEach(k => {
                const info = PLATFORMS[k];
                const col = document.createElement('div');
                col.className = `feed-column ${k}-column hidden`;
                col.innerHTML = `
                    <div class="column-header">
                        <div class="column-title">
                            <i class="${info.icon} color-${k}"></i> ${info.column}
                            <span class="count-badge">0</span>
                        </div>
                        <button class="btn-ghost btn-header-action" data-mark-platform="${k}" title="Marcar todo lo de ${info.label} como leído">
                            <i class="fa-solid fa-check-double"></i>
                        </button>
                    </div>
                    <div class="feed-list"></div>`;
                colWrap.appendChild(col);
                platformCols[k] = { el: col, badge: col.querySelector('.count-badge'), list: col.querySelector('.feed-list') };
            });
        }

        // Tarjetas de estadísticas
        const statWrap = document.getElementById('platform-stats');
        if (statWrap) {
            statWrap.innerHTML = '';
            platformStatEls = {};
            statsSqueeze = false; statsCountOnly = false; { const sc = document.querySelector('.stats-container'); if (sc) sc.classList.remove('stats-squeeze'); }
            en.forEach(k => {
                const info = PLATFORMS[k];
                const card = document.createElement('div');
                card.className = `stat-card ${k}-stat`;
                card.innerHTML = `
                    <div class="stat-icon"><i class="${info.icon}"></i></div>
                    <div class="stat-data">
                        <span class="stat-label">${info.label}</span>
                        <span class="stat-value">0 mensajes</span>
                    </div>`;
                statWrap.appendChild(card);
                platformStatEls[k] = card.querySelector('.stat-value');
            });
        }

        // Selectores de plataforma (filtro, base de datos)
        const fillSelect = (sel, withAll, allLabel, prefix, keys) => {
            if (!sel) return;
            const prev = sel.value;
            sel.innerHTML = (withAll ? `<option value="all">${allLabel}</option>` : '') +
                (keys || PLATFORM_KEYS).map(k => `<option value="${k}">${prefix}${PLATFORMS[k].label}</option>`).join('');
            sel.value = [...sel.options].some(o => o.value === prev) ? prev : (withAll ? 'all' : 'ceneka');
        };
        fillSelect(document.getElementById('select-platform'), true, 'Todas las plataformas', 'Solo ', en);
        const selP = document.getElementById('select-platform');
        if (selP && state.filter.platform !== 'all' && selP.value === 'all') state.filter.platform = 'all';
        fillSelect(document.getElementById('db-select-filter-platform'), true, 'Todas las plataformas', 'Solo ');
        fillSelect(document.getElementById('db-edit-platform'), false, '', '');
        statsPlatformsKey = en.join(',');

        if (!skipRender) render();
    }

    buildPlatformUI(true);

    // Rellenar campos de configuración con valores guardados
    if (document.getElementById('cfg-sl-token')) document.getElementById('cfg-sl-token').value = state.settings.slToken || '';
    if (document.getElementById('cfg-min-display-amount')) document.getElementById('cfg-min-display-amount').value = state.settings.minDisplayAmount || 0;
    if (document.getElementById('cfg-min-tts')) document.getElementById('cfg-min-tts').value = state.settings.minTts || 100;
    if (document.getElementById('cfg-obs-hide-message')) document.getElementById('cfg-obs-hide-message').checked = !!state.settings.obsHideMessage;
    if (document.getElementById('cfg-obs-duration')) document.getElementById('cfg-obs-duration').value = (state.settings.obsDuration || 0);
    if (document.getElementById('cfg-sim-speed')) document.getElementById('cfg-sim-speed').value = state.settings.simSpeed || 10;
    if (document.getElementById('cfg-auto-save-db')) document.getElementById('cfg-auto-save-db').checked = state.settings.autoSaveDb !== false;
    if (els.inputMinAmount && state.settings.minDisplayAmount) els.inputMinAmount.value = state.settings.minDisplayAmount;

    // Restaurar estado de visibilidad de la barra de filtros del medio
    try {
        const savedToolbar = localStorage.getItem('streamdonations_toolbar_visible');
        if (savedToolbar === 'false') {
            state.toolbarVisible = false;
            if (els.mainToolbar) els.mainToolbar.classList.add('hidden');
            if (els.btnToggleToolbar) els.btnToggleToolbar.classList.remove('active');
        }
    } catch (e) {}

    // ==========================================================================
    // FILTROS: palabras prohibidas y usuarios bloqueados
    // ==========================================================================
    const ACCENT_CLASS = { a: '[aáàäâ]', e: '[eéèëê]', i: '[iíìïî1]', o: '[oóòöô0]', u: '[uúùüû]', n: '[nñ]', c: '[cç]' };
    function bannedList(src) {
        return String(src || '').split(/[\n,;]+/).map(w => w.trim()).filter(w => w && w.replace(/\*/g, '').length >= 2).slice(0, 500);
    }
    function wordPattern(w) {
        const wild = /\*$/.test(w);
        const core = w.replace(/\*+$/, '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
        let out = '';
        for (const ch of core) {
            if (ACCENT_CLASS[ch]) out += ACCENT_CLASS[ch];
            else if (/\s/.test(ch)) out += '\\s+';
            else if (ch === '*') out += '[\\p{L}\\p{N}]*';
            else out += ch.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&');
        }
        return out + (wild ? '[\\p{L}\\p{N}]*' : '');
    }
    let censorCacheKey = null, censorRe = null;
    function censorRegex() {
        const src = state.settings.bannedWords || '';
        if (src === censorCacheKey) return censorRe;
        censorCacheKey = src;
        const parts = bannedList(src).map(wordPattern).sort((a, b) => b.length - a.length);
        try {
            censorRe = parts.length ? new RegExp('(?<![\\p{L}\\p{N}])(?:' + parts.join('|') + ')(?![\\p{L}\\p{N}])', 'giu') : null;
        } catch (e) { censorRe = null; }
        return censorRe;
    }
    // where: 'obs' | 'tts' | 'panel'
    function censorOn(where) {
        const st = state.settings;
        if (where === 'obs') return st.censorObs !== false;
        if (where === 'tts') return st.censorTts !== false;
        return !!st.censorPanel;
    }
    function censorText(text, where, force) {
        if (!text) return text || '';
        if (!force && !censorOn(where)) return text;
        const re = censorRegex();
        if (!re) return text;
        // Para buscar: sin letras invisibles metidas en medio de una palabra ("bo\u200Bludo") y con las letras cirílicas o
        // griegas que se ven igual pasadas a las nuestras ("вoludo"). Se tapa sobre el texto original (mismo largo).
        const src = String(text).replace(/(\p{L})[\u00AD\u180E\u200B-\u200D\u2060-\u2064\uFEFF]+(?=\p{L})/gu, '$1');
        const look = src.replace(/[\u0370-\u04FF]/g, c => { const l = NICK_HOMO[c.toLowerCase()]; return l ? (c === c.toLowerCase() ? l : l.toUpperCase()) : c; });
        re.lastIndex = 0;
        let out = '', last = 0, m;
        while ((m = re.exec(look))) {
            if (!m[0].length) { re.lastIndex++; continue; }
            out += src.slice(last, m.index) + (where === 'tts' ? ' ' : '*'.repeat(Math.min(12, Math.max(3, [...m[0]].length))));
            last = m.index + m[0].length;
        }
        return out + src.slice(last);
    }
    // Clave para comparar nombres: ignora mayúsculas, espacios, "@", letras invisibles (\u200B…) y las letras
    // cirílicas o griegas que se ven igual que las nuestras (así un bloqueado no vuelve con "Troll123\u200B" o "Тroll123")
    const NICK_HOMO = { 'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x', 'і': 'i', 'ї': 'i', 'ј': 'j', 'ѕ': 's', 'ԁ': 'd', 'α': 'a', 'β': 'b', 'ε': 'e', 'η': 'n', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x' };
    function nickKey(n) {
        let s = String(n || '');
        try { s = s.normalize('NFKC'); } catch (e) {}
        return s.replace(/[\p{Cf}\s]/gu, '').replace(/^@+/, '').toLowerCase().replace(/[\u0370-\u04FF]/g, c => NICK_HOMO[c] || c);
    }
    function blockedSet() {
        return new Set(String(state.settings.blockedUsers || '').split(/\n+/).map(nickKey).filter(Boolean));
    }
    // Lista de bloqueados con botón "Desbloquear" (se aplica al toque, sin "Guardar cambios")
    function renderBlockedList() {
        const box = document.getElementById('blocked-list'), ta = document.getElementById('cfg-blocked-users');
        if (!box || !ta) return;
        const names = ta.value.split(/\n+/).map(x => x.trim()).filter(Boolean);
        box.innerHTML = names.length
            ? names.map((n, i) => `<span class="blocked-chip"><i class="fa-solid fa-user-slash"></i> <span>${escapeHTML(n)}</span><button type="button" class="btn btn-sm btn-outline" data-unblock="${i}"><i class="fa-solid fa-unlock"></i> Desbloquear</button></span>`).join('')
            : '<small class="blocked-empty">No bloqueaste a nadie.</small>';
        box.querySelectorAll('[data-unblock]').forEach(b => b.addEventListener('click', () => {
            const nick = names[+b.dataset.unblock]; if (!nick) return;
            if (isBlocked(nick)) toggleBlockUser(nick, false); else { state.settings.blockedUsers = names.filter((x, j) => j !== +b.dataset.unblock).join('\n'); persistSettings(); }
            ta.value = String(state.settings.blockedUsers || '');
            renderBlockedList();
        }));
    }
    { const ta = document.getElementById('cfg-blocked-users'); if (ta) ta.addEventListener('input', () => { clearTimeout(ta._t); ta._t = setTimeout(renderBlockedList, 300); }); }
    function isBlocked(nick, test) { const k = nickKey(nick); return !!k && (test ? testBox.blocked.has(k) : blockedSet().has(k)); }
    function setBlocked(nick, on) {
        const k = nickKey(nick);
        if (!k) return;
        const lines = String(state.settings.blockedUsers || '').split(/\n+/).map(x => x.trim()).filter(Boolean)
            .filter(x => nickKey(x) !== k);
        if (on) lines.push(String(nick).trim().replace(/^@+/, ''));
        state.settings.blockedUsers = lines.join('\n');
        persistSettings();
    }
    // Lo que se manda a OBS (nombre y mensaje ya filtrados)
    function overlayPayload(d) {
        return {
            ...d,
            nick: censorText(d.nick, 'obs'),
            message: obsMessage(censorText(d.message, 'obs')),
            sty: mergedStyle(d, 'obs'),
            amtColor: amountColor(d, 'obs'),
            rank: (r => r ? { name: r.name, icon: r.icon, color: r.color, count: r.count, showName: r.showName, badgeColor: r.badgeColor, badgeFx: r.badgeFx } : null)(rankFor(d.nick, 'obs', d.isTest)),
            obsHideMessage: !!state.settings.obsHideMessage,
            obsDuration: state.settings.obsDuration || 0,
            accum: accumFor(d),
            val: (v => v === null ? null : Math.round(v * 100) / 100)(toARS(d)), // en tu moneda: para el mínimo y el orden por monto de "Replicar en OBS"
            ...(isFeatured(d) ? { feat: true, featSty: featStyleFor(d) } : {})
        };
    }
    // Total que donó esa persona (en este directo, hoy o en 30 días), para el chip "acum." de OBS
    function accumFor(d) {
        const mode = state.settings.obsAccum;
        if (!['session', 'today', '30'].includes(mode)) return '';
        const k = nickKey(d.nick);
        if (!k) return '';
        const since = mode === 'session' ? (state.settings.sessionStart || 0) : mode === 'today' ? new Date().setHours(0, 0, 0, 0) : Date.now() - 30 * 86400000;
        let t = 0, seen = false;
        state.donations.forEach(x => {
            if (x.id === d.id) seen = true;
            if (!!x.isTest === !!d.isTest && !x.blocked && nickKey(x.nick) === k && (x.timestamp || 0) >= since) t += toARS(x) || 0;
        });
        if (!seen) t += toARS(d) || 0;
        return t > 0 ? formatMoney(Math.round(t), 'LOCAL') : '';
    }
    function panelNick(n) { return censorText(n, 'panel'); }

    // --- Core Action: Add Donation ---
    function addDonation(item) {
        if (!item) return;
        const amountNum = parseFloat(item.amount) || 0;
        const tier = tierFor(item.platform, amountNum, item.currency);

        const donation = {
            id: item.id || ('don_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5)),
            platform: platformKey(item.platform), // 'ceneka' | 'youtube' | 'twitch' | 'kick'
            nick: item.nick || 'Anónimo',
            amount: amountNum,
            currency: item.currency || 'ARS',
            formattedAmount: String(item.formattedAmount || formatMoney(amountNum, item.currency || 'ARS')).replace(/[<>&"'`]/g, ''),
            message: item.message || '',
            timestamp: item.timestamp || Date.now(),
            isRead: false,
            tier: tier,
            avatar: item.avatar || null,
            isTest: !!item.isTest,
            quickTest: !!item.quickTest
        };

        Object.assign(donation, safeDonation(donation));
        if (typeof syncPendingRead === 'function' && syncPendingRead(donation.id)) donation.isRead = true;
        // Usuario bloqueado: se guarda (suma a los totales) pero va directo a "Leídos", sin sonido, voz ni OBS
        if (isBlocked(donation.nick, donation.isTest)) { donation.isRead = true; donation.blocked = true; }
        state.donations.unshift(donation);
        saveDonationsToStorage();

        // Si es la primera donación de una plataforma, aparece su tarjeta de estadísticas
        if (activePlatforms().join(',') !== statsPlatformsKey) { lastVisibleKey = activePlatforms().join(','); buildPlatformUI(true); sendObsStyle(); }
        
        // Plataforma sin mostrar (por ej. un canal marcado "Solo Ceneka"): se guarda en el historial,
        // pero no suena, no se lee en voz alta, no va a OBS ni muestra aviso
        if (!isVisiblePlatform(donation.platform)) { render(); return; }
        // La otra PC ya la marcó como leída antes de que llegara acá: no suena ni va a OBS
        if (donation.isRead) { render(); return; }

        // Recuperada (llegó con la app cerrada): queda pendiente y va a OBS, pero sin sonido, voz ni cartel
        const delay = !donation.quickTest && state.settings.obsDelayOn ? Math.min(60, Math.max(1, parseInt(state.settings.obsDelay, 10) || 5)) : 0;
        if (item.recovered) {
            if (delay) { donation.quietHold = true; holdDonation(donation, delay); } else pushToOverlay(donation);
            render(); return;
        }

        // Retraso: primero se ve en el panel y recién después sale en OBS, con sonido y voz
        if (delay) {
            holdDonation(donation, delay);
        } else {
            playDonationSound(donation.tier, donation);
            speakDonation(donation);
            pushToOverlay(donation);
        }
        if (!donation.isTest) noteNewWhileInSettings();
        
        if (state.settings.donationToasts !== false) showToast(
            `<strong style="color: ${platformInfo(donation.platform).color}">` +
            `${platformInfo(donation.platform).label.toUpperCase()}</strong>: ${escapeHTML(donation.nick)} donó ${escapeHTML(donation.formattedAmount)}!`,
            donation.platform
        );

        render();
    }

    // --- Filter & Sort Logic ---
    function getFilteredDonations() {
        const vis = visiblePlatforms();
        return state.donations.filter(item => {
            // Si estamos en modo "Pendientes", solo muestra !item.isRead.
            // Si estamos en modo "Chats Leídos", solo muestra item.isRead.
            if (state.showOnlySaved) {
                if (!item.saved) return false;
            } else if (state.showOnlyRead ? !item.isRead : (item.isRead && !(state.layout === 'obs' && state.filter.search))) {
                return false; // buscando: aparecen también las leídas
            }

            if (state.filter.search) {
                const q = state.filter.search.toLowerCase();
                const matchNick = item.nick.toLowerCase().includes(q);
                const matchMsg = item.message.toLowerCase().includes(q);
                if (!matchNick && !matchMsg) return false;
            }

            if (state.filter.platform !== 'all' && item.platform !== state.filter.platform) {
                return false;
            }

            // Solo plataformas con la conexión agregada y funcionando
            if (!vis.includes(platformKey(item.platform))) return false;

            // Monto Mínimo: combina configuración global y filtro de barra de herramientas
            const minThresh = Math.max(state.settings.minDisplayAmount || 0, state.filter.minAmount || 0);
            if (belowMin(item, minThresh)) {
                return false;
            }

            // Filtro de fecha: solo mostrar donaciones desde la fecha/hora elegida
            if (state.filter.dateFrom) {
                const fromTime = state.filter.dateFrom.getTime();
                if (item.timestamp < fromTime) {
                    return false;
                }
            }

            // Filtro de fecha: solo mostrar donaciones hasta la fecha/hora elegida
            if (state.filter.dateTo) {
                const toTime = state.filter.dateTo.getTime();
                if (item.timestamp > toTime) {
                    return false;
                }
            }

            return true;
        }).sort((a, b) => {
            switch (state.filter.sort) {
                case 'newest':
                    return b.timestamp - a.timestamp;
                case 'oldest':
                    return a.timestamp - b.timestamp;
                case 'highest':
                    return sortValue(b) - sortValue(a);
                case 'lowest':
                    return sortValue(a) - sortValue(b);
                default:
                    return b.timestamp - a.timestamp;
            }
        });
    }

    // --- Render Cards & Stats ---
    // Barra de la destacada (solo vos): todo actúa sobre la que está destacada en la lista y en el directo
    function paintActbar() {
        const it = state.obsFocusId ? state.donations.find(d => d.id === state.obsFocusId && !d.isRead) : null;
        const nick = $('oa-nick'); if (!nick) return;
        $('obs-actbar').classList.toggle('hidden', state.settings.readMode !== true);
        nick.textContent = it ? panelNick(it.nick) : 'ninguna';
        $('oa-amt').textContent = it && state.showAmounts ? (it.formattedAmount || '') : '';
        ['oa-read', 'oa-save', 'oa-user', 'oa-big'].forEach(k => { $(k).disabled = !it; });
        const sv = $('oa-save');
        sv.classList.toggle('is-saved', !!(it && it.saved));
        sv.querySelector('i').className = it && it.saved ? 'fa-solid fa-bookmark' : 'fa-regular fa-bookmark';
        sv.querySelector('span').textContent = it && it.saved ? 'Guardada' : 'Guardar';
    }
    {
        const cur = () => state.obsFocusId && state.donations.find(d => d.id === state.obsFocusId && !d.isRead);
        $('oa-read').addEventListener('click', () => { const it = cur(); if (it) window.toggleReadState(it.id); });
        $('oa-save').addEventListener('click', () => { const it = cur(); if (it) { window.toggleSavedState(it.id); paintActbar(); } });
        $('oa-user').addEventListener('click', (e) => { const it = cur(); if (it) { e.stopPropagation(); openUserMenu(it.id, e.currentTarget); } });
        $('oa-big').addEventListener('click', () => { const it = cur(); if (it) window.openFocusModal(it.id); });
        paintActbar();
    }

    // Vista OBS: las donaciones en espera (retraso antes de OBS) no están todavía en la vista del público,
    // así que se muestran en una franja arriba que solo ves vos, para leerlas, mostrarlas ya o descartarlas
    function renderHoldStrip() {
        const box = document.getElementById('obs-hold'); if (!box) return;
        const held = state.layout === 'obs' ? state.donations.filter(d => d.holdUntil && !d.isRead && !d.blocked).sort((a, b) => a.holdUntil - b.holdUntil) : [];
        box.classList.toggle('hidden', !held.length);
        if (!held.length) { box.innerHTML = ''; return; }
        box.innerHTML = `<div class="oh-title"><i class="fa-solid fa-hourglass-half"></i> En espera <span>Solo las ves vos. Salen en OBS cuando termina la cuenta.</span></div>` + held.map(d => {
            const pi = platformInfo(d.platform);
            const left = Math.max(0, Math.ceil((d.holdUntil - Date.now()) / 1000));
            return `<div class="oh-row" data-act="focus" data-id="${escapeHTML(d.id)}" title="Ver en grande">
                <span class="oh-dot" style="background:${pi.color}"></span>
                <strong class="oh-nick">${escapeHTML(panelNick(d.nick))}</strong>
                <span class="oh-amt">${state.showAmounts ? escapeHTML(d.formattedAmount || '') : ''}</span>
                <span class="oh-msg">${escapeHTML(d.message || '')}</span>
                <span class="oh-left" data-until="${d.holdUntil}">${left} s</span>
                <button type="button" class="btn btn-sm btn-primary" data-act="release" data-id="${escapeHTML(d.id)}"><i class="fa-solid fa-eye"></i> Mostrar ya</button>
                <button type="button" class="btn btn-sm btn-outline" data-act="discard" data-id="${escapeHTML(d.id)}"><i class="fa-solid fa-xmark"></i> Descartar</button>
            </div>`;
        }).join('');
    }
    setInterval(() => {
        const box = document.getElementById('obs-hold');
        if (!box || box.classList.contains('hidden')) return;
        box.querySelectorAll('.oh-left').forEach(s => { s.textContent = Math.max(0, Math.ceil((+s.dataset.until - Date.now()) / 1000)) + ' s'; });
    }, 1000);

    function render() {
        const filtered = getFilteredDonations();
        try { renderHoldStrip(); } catch (e) {}
        try { paintActbar(); } catch (e) {}
        try { applyObsEmbed(); const w = embedWin(); if (w) w.postMessage({ type: 'EMBED_SAVED', ids: state.donations.filter(d => d.saved && !d.isRead).map(d => d.id) }, '*'); } catch (e) {}

        updateStats();
        updateGoal();
        updateTestCount();

        els.badgeUnified.textContent = filtered.length;
        const splitEmpty = document.getElementById('split-empty');
        renderColumnChips(filtered);

        // Vista dividida: columnas elegidas (o la del filtro "Origen") / vista unificada: todo junto
        if (state.layout === 'split') {
            const chosen = visiblePlatforms().filter(k => (state.settings.splitColumns || []).includes(k));
            const shown = state.filter.platform === 'all' ? chosen : [state.filter.platform];
            PLATFORM_KEYS.forEach(k => {
                const col = platformCols[k];
                if (col) col.el.classList.toggle('hidden', !shown.includes(k));
            });
            els.colUnified.classList.add('hidden');
            if (splitEmpty) splitEmpty.classList.toggle('hidden', shown.length > 0);
            els.feedWrapper.classList.toggle('split-mode', shown.length > 1);
        } else {
            PLATFORM_KEYS.forEach(k => { if (platformCols[k]) platformCols[k].el.classList.add('hidden'); });
            els.colUnified.classList.remove('hidden');
            if (splitEmpty) splitEmpty.classList.add('hidden');
            els.feedWrapper.classList.remove('split-mode');
        }

        // Con la vista OBS en pantalla, tu lista personal está oculta: no se rearma en cada donación
        // (con una lluvia de 300 la app quedaba trabada varios segundos); se arma cuando la abrís
        if (els.feedWrapper.classList.contains('hidden')) return;

        PLATFORM_KEYS.forEach(k => {
            const col = platformCols[k];
            if (!col) return;
            const items = filtered.filter(d => platformKey(d.platform) === k);
            col.badge.textContent = items.length;
            const info = PLATFORMS[k];
            renderList(col.list, items, state.showOnlySaved ? `No hay ${info.unit} guardados de ${info.label}.` : state.showOnlyRead ? `No hay ${info.unit} leídos de ${info.label}.` : `No hay ${info.unit} pendientes de ${info.label}.`);
        });

        const emptyUnified = state.showOnlySaved
            ? 'Todavía no guardaste ninguna donación.'
            : state.showOnlyRead
            ? 'No hay chats en el historial de leídos.' 
            : 'No hay donaciones pendientes activas.';

        renderList(els.listUnified, filtered, emptyUnified);
    }

    function renderList(container, items, emptyText) {
        if (items.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fa-solid ${state.showOnlySaved ? 'fa-bookmark' : 'fa-inbox'}"></i>
                    <p>${emptyText}</p>
                    <span>${state.showOnlySaved ? 'Tocá el marcador de una tarjeta para guardarla acá. Queda guardada aunque la marques como leída.' : state.showOnlyRead ? 'Los mensajes marcados como leídos aparecerán aquí.' : 'Los eventos nuevos aparecerán automáticamente.'}</span>
                </div>
            `;
            return;
        }

        // Si estás leyendo más abajo, la lista no salta cuando llegan nuevas: se mantiene la tarjeta que mirabas
        // (funciona tanto si se desplaza la lista como si se desplaza toda la página en pantallas bajas)
        const listScrolls = container.scrollHeight > container.clientHeight + 2;
        const reading = listScrolls ? container.scrollTop > 30 : window.scrollY > 30;
        let anchorId = null, anchorTop = 0;
        if (reading && container.offsetParent !== null) {
            const top = listScrolls ? container.getBoundingClientRect().top : 0;
            for (const c of container.querySelectorAll('.donation-card')) {
                const r = c.getBoundingClientRect();
                if (r.bottom > top + 5) { anchorId = c.dataset.id; anchorTop = r.top; break; }
            }
        }
        container.innerHTML = items.map(item => createCardHTML(item)).join('');
        if (anchorId) {
            const again = container.querySelector(`.donation-card[data-id="${anchorId}"]`);
            if (again) {
                const delta = again.getBoundingClientRect().top - anchorTop;
                if (listScrolls) container.scrollTop += delta;
                else window.scrollBy(0, delta);
            }
        }
    }

    function createCardHTML(item) {
        const timeAgo = formatTimeAgo(item.timestamp);
        const readClass = item.isRead ? 'is-read' : '';
        const platformBadgeClass = platformKey(item.platform);
        const platformIcon = platformInfo(item.platform).icon;

        const readActionBtn = item.isRead 
            ? `<button class="btn-card-action" data-act="toggle-read" data-id="${item.id}" title="Restaurar a pendientes">
                   <i class="fa-solid fa-arrow-rotate-left"></i> Restaurar
               </button>`
            : `<button class="btn-card-action is-read-btn" data-act="toggle-read" data-id="${item.id}" title="Marcar leída" aria-label="Marcar leída">
                   <i class="fa-solid fa-check ico-check"></i>${EYE_SVG}
               </button>`;
        const saveBtn = item.saved
            ? `<button class="btn-card-action save-btn is-saved" data-act="save" data-id="${item.id}" title="Guardada (tocá para quitarla)" aria-pressed="true" aria-label="Guardada">
                   <i class="fa-solid fa-bookmark"></i>
               </button>`
            : `<button class="btn-card-action save-btn" data-act="save" data-id="${item.id}" title="Guardar" aria-pressed="false" aria-label="Guardar">
                   <i class="fa-regular fa-bookmark"></i>
               </button>`;

        // Estilo (rango y/o donación grande): los bordes animados solo mientras está pendiente
        const rk = item.blocked ? null : rankFor(item.nick, 'panel', item.isTest);
        const sty = mergedStyle(item, 'panel', rk) || {};
        const nickFx = tfxAttr(sty.nick), amtFx = tfxAttr(sty.amount);
        const amtCol = amountColor(item, 'panel');
        return `
            <div class="donation-card pf-${platformBadgeClass} ${item.tier} ${readClass}${sty.card && !item.isRead ? ' sfx-host' : ''}" data-id="${item.id}" data-act="focus">${item.isRead ? '' : ringHTML(sty.card)}
                <div class="card-header">
                    <div class="donor-info">
                        <div class="donor-avatar">
                            ${item.avatar ? `<img src="${item.avatar}" alt="">` : escapeHTML(firstGrapheme(panelNick(item.nick)))}
                        </div>
                        <div class="donor-meta">
                            <div class="donor-nick">
                                <span class="donor-nick-text user-link${nickFx.cls}" data-act="user" data-id="${item.id}" role="button" tabindex="0" title="Opciones de este usuario"${nickFx.style ? ` style="${nickFx.style}"` : ''}>${escapeHTML(panelNick(item.nick))}</span>
                                ${rankBadgeHTML(rk, sty.rank)}
                                ${item.isTest ? '<span class="test-tag">PRUEBA</span>' : ''}
                                ${item.holdUntil && !item.isRead ? `<span class="hold-tag"><i class="fa-solid fa-hourglass-half"></i> En espera <button type="button" data-act="release" data-id="${item.id}">Mostrar ya</button></span>` : ''}
                                ${item.blocked ? '<span class="test-tag blocked-tag"><i class="fa-solid fa-user-slash"></i> BLOQUEADO</span>' : ''}
                                <span class="platform-tag ${platformBadgeClass}">
                                    <i class="${platformIcon}"></i> ${platformInfo(item.platform).label}
                                </span>
                                <span class="amount-badge${amtFx.cls}"${(amtCol || amtFx.style) ? ` style="${amtCol ? `--accent-color:${amtCol};` : ''}${amtFx.style}"` : ''}>${escapeHTML(item.formattedAmount)}</span>
                            </div>
                            <span class="timestamp"><i class="fa-regular fa-clock"></i> ${timeAgo}</span>
                        </div>
                    </div>
                    <div class="card-read-action">
                        ${saveBtn}${readActionBtn}
                    </div>
                </div>
                ${item.message ? `<div class="card-message${sty.msg && !item.isRead ? ' sfx-host' : ''}">${item.isRead ? '' : ringHTML(sty.msg)}${messageHTML(item.message)}</div>` : ''}
            </div>
        `;
    }

    // ==========================================================================
    // COPIA COMPLETA (configuración + historial) y DONACIONES
    // ==========================================================================
    function fullBackupData() {
        return {
            app: 'StreamDonations', type: 'full-backup', version: APP_VERSION, date: new Date().toISOString(),
            settings: state.settings,
            donations: state.donations,
            toolbarVisible: localStorage.getItem('streamdonations_toolbar_visible')
        };
    }
    // Imágenes y sonidos que se guardan aparte (fondos, sonidos propios e íconos propios)
    const MEDIA_KEY_RE = /^(panelBg|obsBg|cardCorner|cardBg|alertSound|alertSoundBig|icon:[a-z0-9]{6,24})$/;
    const MEDIA_TYPE_RE = /^(image\/(png|gif|webp|jpeg|svg\+xml)|audio\/[a-z0-9.+-]{1,30})$/;
    function mediaKeys() {
        return ['panelBg', 'obsBg', 'cardCorner', 'cardBg', 'alertSound', 'alertSoundBig', ...(state.settings.customIcons || []).map(ic => 'icon:' + ic.id)];
    }
    function blobToBase64(blob) {
        return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(blob); });
    }
    function base64ToBlob(b64, type) {
        const bin = atob(b64), arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return new Blob([arr], { type });
    }
    function collectMedia() {
        if (!window.SDStore) return Promise.resolve({});
        const out = {};
        return Promise.all(mediaKeys().map(k => SDStore.get(k).then(b => {
            if (!b || !b.size) return;
            return blobToBase64(b).then(data => { out[k] = { type: b.type || '', data }; });
        }).catch(() => {}))).then(() => out);
    }
    function exportFullBackup(withMedia) {
        const d = new Date();
        const name = 'StreamDonations-copia-' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + '.json';
        return (withMedia ? collectMedia() : Promise.resolve(null)).then(media => {
        const data = fullBackupData();
        if (media && Object.keys(media).length) data.media = media;
        const blob = new Blob([JSON.stringify(data, null, media ? 0 : 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
        return { name, mb: blob.size / 1048576, files: media ? Object.keys(media).length : 0 };
        });
    }
    // Guarda en esta PC las imágenes y sonidos que trae una copia (solo los tipos y tamaños permitidos)
    function restoreMedia(media) {
        if (!media || typeof media !== 'object' || !window.SDStore) return Promise.resolve(0);
        let total = 0, n = 0;
        const jobs = Object.keys(media).slice(0, 60).map(k => {
            const m = media[k];
            if (!MEDIA_KEY_RE.test(k) || !m || typeof m.data !== 'string' || !MEDIA_TYPE_RE.test(m.type || '')) return null;
            const size = Math.floor(m.data.length * 0.75);
            const max = k.startsWith('icon:') ? 220 * 1024 : (/Bg$|^card/.test(k) ? 8.5 * 1048576 : 3.2 * 1048576);
            if (size > max || (total += size) > 64 * 1048576) return null;
            try { const blob = base64ToBlob(m.data, m.type); n++; return SDStore.put(k, blob).catch(() => { n--; }); } catch (e) { return null; }
        });
        return Promise.all(jobs).then(() => n);
    }
    function importFullBackup(file) {
        const reader = new FileReader();
        reader.onload = async () => {
            let data;
            try { data = JSON.parse(reader.result); } catch (e) { showToast('El archivo no es una copia válida', 'warning'); return; }
            if (!data || data.type !== 'full-backup' || !data.settings) {
                showToast('Ese archivo no es una "copia completa". Para importar solo donaciones usá Base de datos.', 'warning');
                return;
            }
            // Una copia dañada no tiene que borrar tu configuración: se revisa la forma antes de preguntar
            const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
            if (!isObj(data.settings) || (data.donations !== undefined && !Array.isArray(data.donations))) {
                showToast('La copia está dañada: no se cambió nada', 'warning');
                return;
            }
            const n = Array.isArray(data.donations) ? data.donations.length : 0;
            const nm = data.media && typeof data.media === 'object' ? Object.keys(data.media).length : 0;
            if (!await askConfirm(`¿Reemplazar la configuración y el historial actuales con esta copia?\n\nIncluye ${n} donaciones y tus conexiones${nm ? ` y ${nm} imágenes o sonidos` : ''}.`)) return;
            applyFullBackup(data);
        };
        reader.readAsText(file);
    }
    // Guarda una copia completa (archivo importado o datos traídos de la versión anterior) y recarga
    function applyFullBackup(data) {
            // Todo o nada: si algo no entra, se deja todo como estaba (antes quedaba la configuración nueva con el historial viejo)
            const KEYS = ['streamdonations_chats_db', 'streamdonations_settings', 'streamdonations_toolbar_visible', 'streamdonations_welcome_done'];
            const prev = {};
            KEYS.forEach(k => { try { prev[k] = localStorage.getItem(k); } catch (e) { prev[k] = null; } });
            const dons = Array.isArray(data.donations) ? data.donations.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : [];
            try {
                localStorage.setItem('streamdonations_chats_db', JSON.stringify(dons)); // lo más grande primero
                localStorage.setItem('streamdonations_settings', JSON.stringify(data.settings));
                if (data.toolbarVisible !== null && data.toolbarVisible !== undefined) localStorage.setItem('streamdonations_toolbar_visible', data.toolbarVisible);
                localStorage.setItem('streamdonations_welcome_done', '1');
            } catch (e) {
                KEYS.forEach(k => { try { localStorage.removeItem(k); if (prev[k] !== null) localStorage.setItem(k, prev[k]); } catch (e2) {} });
                showToast('La copia no entra en el espacio de la app: no se cambió nada', 'warning');
                return;
            }
            restoreMedia(data.media).then(() => location.reload(), () => location.reload());
    }
    function initBackupAndDonate() {
        const ex = document.getElementById('btn-full-export');
        const im = document.getElementById('btn-full-import');
        const fi = document.getElementById('full-import-file');
        if (ex) ex.addEventListener('click', () => {
            const withMedia = !$('cfg-backup-media') || $('cfg-backup-media').checked;
            ex.disabled = true;
            exportFullBackup(withMedia).then(r => {
                showToast('Copia guardada en Descargas: ' + escapeHTML(r.name) + (r.files ? ` (con ${r.files} imágenes o sonidos, ${r.mb.toFixed(1)} MB)` : ''), 'success');
            }).catch(() => showToast('No se pudo guardar la copia', 'warning')).finally(() => { ex.disabled = false; });
        });
        if (im && fi) {
            im.addEventListener('click', () => fi.click());
            fi.addEventListener('change', () => { if (fi.files && fi.files[0]) importFullBackup(fi.files[0]); fi.value = ''; });
        }
        document.querySelectorAll('.btn-copy-donate').forEach(cp => cp.addEventListener('click', () => {
            const url = cp.dataset.url;
            (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(
                () => showToast('Link copiado', 'success'),
                () => { prompt('Copiá el link:', url); }
            );
        }));
    }
    initBackupAndDonate();

    // ==========================================================================
    // SINCRONIZAR CON OTRA PC (stream entre dos personas)
    // Las dos PCs tienen los mismos canales; por un canal privado (ntfy.sh) se avisan
    // qué donaciones se marcaron como leídas o se restauraron. Solo viajan códigos de
    // donación, nunca nombres, montos, mensajes ni tokens.
    // ==========================================================================
    const SYNC_SERVER = 'https://ntfy.sh';
    const SYNC_DEVICE = (() => {
        try {
            let d = localStorage.getItem('sd_device_id');
            if (!d) { d = 'pc_' + Math.random().toString(36).slice(2, 10); localStorage.setItem('sd_device_id', d); }
            return d;
        } catch (e) { return 'pc_' + Math.random().toString(36).slice(2, 10); }
    })();
    var syncSource = null, syncStatus = 'off', syncSnapshot = null, syncApplying = false;
    var syncPending = new Map(); // marcas que llegaron antes que la donación (id -> leída)
    var syncOutbox = { r: new Set(), u: new Set() }, syncTimer = null, syncRetry = null;

    function syncCodeValid(c) { return /^sd-[a-z0-9]{20,40}$/.test(c || ''); }
    function syncTopic() { return syncCodeValid(state.settings.syncCode) ? state.settings.syncCode : ''; }
    function syncShareable(d) { return d && d.id && !d.isTest && /^(se|sl)_/.test(d.id); }

    function syncTakeSnapshot() {
        syncSnapshot = new Map();
        state.donations.forEach(d => { if (syncShareable(d)) syncSnapshot.set(d.id, !!d.isRead); });
    }

    // Se llama cada vez que se guardan las donaciones: detecta qué cambió y lo avisa a la otra PC
    function syncNoteChanges() {
        if (!syncTopic() || syncApplying) return;
        if (!syncSnapshot) { syncTakeSnapshot(); return; }
        state.donations.forEach(d => {
            if (!syncShareable(d)) return;
            const before = syncSnapshot.get(d.id), now = !!d.isRead;
            if (before === undefined) {
                // Donación nueva: si ya llega leída por algo de acá (no por la otra PC), también se avisa
                syncSnapshot.set(d.id, now);
                return;
            }
            if (before !== now) {
                syncSnapshot.set(d.id, now);
                (now ? syncOutbox.r : syncOutbox.u).add(d.id);
                (now ? syncOutbox.u : syncOutbox.r).delete(d.id);
            }
        });
        if (syncOutbox.r.size || syncOutbox.u.size) {
            clearTimeout(syncTimer);
            syncTimer = setTimeout(syncFlush, 1000); // junta las marcas hechas en el mismo segundo
        }
    }

    function syncFlush() {
        const topic = syncTopic();
        if (!topic) return;
        const r = [...syncOutbox.r], u = [...syncOutbox.u];
        syncOutbox.r.clear(); syncOutbox.u.clear();
        // De a 60 códigos por mensaje (cada mensaje tiene un tamaño máximo)
        // Si falla (sin internet o el servidor pide esperar), vuelve a la cola y se reintenta en 15 s
        const send = (part) => fetch(SYNC_SERVER + '/' + topic, { method: 'POST', body: JSON.stringify(part) })
            .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); })
            .catch(() => {
                (part.r || []).forEach(x => { if (!syncOutbox.u.has(x)) syncOutbox.r.add(x); });
                (part.u || []).forEach(x => { if (!syncOutbox.r.has(x)) syncOutbox.u.add(x); });
                clearTimeout(syncTimer); syncTimer = setTimeout(syncFlush, 15000);
            });
        for (let i = 0; i < Math.max(r.length, u.length); i += 60) {
            send({ v: 1, from: SYNC_DEVICE, r: r.slice(i, i + 60), u: u.slice(i, i + 60) });
        }
    }

    // Marca que llegó de la otra PC para una donación que acá todavía no apareció
    function syncPendingRead(id) {
        if (!syncPending.has(id)) return false;
        const v = syncPending.get(id);
        syncPending.delete(id);
        return v;
    }

    function syncApply(msg) {
        if (!msg || msg.from === SYNC_DEVICE) return;
        const valid = x => typeof x === 'string' && /^(se|sl)_[A-Za-z0-9_.-]{1,80}$/.test(x);
        const reads = (Array.isArray(msg.r) ? msg.r : []).filter(valid).slice(0, 200);
        const unreads = (Array.isArray(msg.u) ? msg.u : []).filter(valid).slice(0, 200);
        if (!reads.length && !unreads.length) return;
        let changed = 0;
        syncApplying = true;
        try {
            const apply = (id, val) => {
                const d = state.donations.find(x => x.id === id);
                if (!d) { syncPending.set(id, val); if (syncPending.size > 500) syncPending.delete(syncPending.keys().next().value); return; }
                if (!!d.isRead !== val) {
                    d.isRead = val;
                    if (val) dismissOverlayAlert(d.id); else if (typeof pushToOverlay === 'function' && isVisiblePlatform(d.platform)) pushToOverlay(d);
                    changed++;
                }
                if (syncSnapshot) syncSnapshot.set(id, val);
            };
            reads.forEach(id => apply(id, true));
            unreads.forEach(id => apply(id, false));
            if (changed) { saveDonationsToStorage(); render(); }
        } finally {
            syncApplying = false;
        }
    }

    function setSyncStatus(st) {
        syncStatus = st;
        const el = $('sync-status');
        if (el) {
            const txt = { off: 'Apagado', connecting: 'Conectando…', on: 'Sincronizado', error: 'Sin conexión (reintentando)' }[st];
            el.className = 'sl-status ' + ({ on: 'connected', connecting: 'connecting', error: 'error' }[st] || '');
            el.querySelector('span').textContent = txt;
        }
        const badge = $('sync-badge');
        if (badge) badge.classList.toggle('hidden', st === 'off');
        if (badge) badge.classList.toggle('error', st === 'error');
    }

    function syncConnect() {
        syncDisconnect(true);
        const topic = syncTopic();
        if (!topic || typeof EventSource === 'undefined') { setSyncStatus('off'); return; }
        setSyncStatus('connecting');
        syncTakeSnapshot();
        // "since": trae lo que la otra PC marcó mientras esta estaba cerrada (hasta 12 h)
        const since = state.settings.syncLastSeen ? Math.max(Math.floor(state.settings.syncLastSeen / 1000) - 5, Math.floor(Date.now() / 1000) - 12 * 3600) : '10m';
        const es = new EventSource(SYNC_SERVER + '/' + topic + '/sse?since=' + since);
        syncSource = es;
        es.onopen = () => { if (syncSource === es) setSyncStatus('on'); };
        es.onmessage = (ev) => {
            let data;
            try { data = JSON.parse(ev.data); } catch (e) { return; }
            if (!data || data.event !== 'message') return;
            let msg;
            try { msg = JSON.parse(data.message); } catch (e) { return; }
            syncApply(msg);
            state.settings.syncLastSeen = Date.now();
            clearTimeout(syncRetry);
            syncRetry = setTimeout(persistSettings, 2000);
        };
        es.onerror = () => { if (syncSource === es) setSyncStatus(es.readyState === 2 ? 'error' : 'connecting'); if (es.readyState === 2) setTimeout(() => { if (syncSource === es) syncConnect(); }, 10000); };
    }

    function syncDisconnect(silent) {
        if (syncSource) { try { syncSource.close(); } catch (e) {} }
        syncSource = null;
        if (!silent) setSyncStatus('off');
    }

    function renderSyncForm() {
        const code = syncTopic();
        $('sync-code-show').value = code || '';
        $('sync-active').classList.toggle('hidden', !code);
        $('sync-inactive').classList.toggle('hidden', !!code);
        setSyncStatus(code ? (syncSource ? syncStatus : 'connecting') : 'off');
    }

    function initSync() {
        $('btn-sync-create').addEventListener('click', () => {
            const rnd = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
            state.settings.syncCode = 'sd-' + rnd;
            state.settings.syncLastSeen = Date.now();
            persistSettings();
            renderSyncForm();
            syncConnect();
            showToast('Código creado: pasáselo a la otra persona', 'success');
        });
        $('btn-sync-join').addEventListener('click', () => {
            const c = $('sync-code-input').value.trim().toLowerCase();
            if (!syncCodeValid(c)) { showToast('Ese código no es válido. Copialo completo (empieza con "sd-").', 'warning'); return; }
            state.settings.syncCode = c;
            state.settings.syncLastSeen = Date.now() - 12 * 3600 * 1000;
            persistSettings();
            $('sync-code-input').value = '';
            renderSyncForm();
            syncConnect();
            showToast('Sincronización activada', 'success');
        });
        $('btn-sync-copy').addEventListener('click', () => {
            const c = syncTopic();
            (navigator.clipboard ? navigator.clipboard.writeText(c) : Promise.reject()).then(() => showToast('Código copiado', 'success'), () => prompt('Copiá el código:', c));
        });
        $('btn-sync-stop').addEventListener('click', async () => {
            if (!await askConfirm('¿Dejar de sincronizar con la otra PC?')) return;
            state.settings.syncCode = '';
            persistSettings();
            syncDisconnect();
            renderSyncForm();
        });
        renderSyncForm();
        if (syncTopic()) syncConnect();
    }
    initSync();

    // ==========================================================================
    // AVISO DE ACTUALIZACIÓN: al abrir, compara la versión con la publicada
    // ==========================================================================
    // Archivo con la última versión. Puede ser JSON:
    //   { "version": "1.5.2", "url": "https://...", "notes": "Qué cambió", "minVersion": "1.5.0",
    //     "linkText": "Mirá las novedades", "linkUrl": "https://..." }   (los dos últimos son opcionales)
    // o solo el número en texto plano: 1.5.2
    // GitHub publica este archivo solo cada vez que sale una versión nueva (ver .github/workflows/publicar.yml)
    const UPDATE_URL = 'https://raw.githubusercontent.com/Chatran666/streamdonations/actualizaciones/latest.json';
    const DOWNLOAD_PAGE = 'https://github.com/Chatran666/streamdonations/releases/latest';

    function versionParts(v) { return String(v || '0').trim().replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0).concat([0, 0, 0]).slice(0, 3); }
    function compareVersions(a, b) {
        const x = versionParts(a), y = versionParts(b);
        for (let i = 0; i < 3; i++) { if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1; }
        // Una versión de prueba (2.0.0-beta.3) es anterior a la final (2.0.0)
        const pa = /-/.test(String(a)), pb = /-/.test(String(b));
        return pa === pb ? 0 : (pa ? -1 : 1);
    }
    // De todas las novedades publicadas, solo las de las versiones que te faltan (más nueva que la tuya, hasta la nueva)
    function notesSince(notes, from, to) {
        const re = /^Novedades de la (\d+\.\d+\.\d+)[^\n]*:/gm;
        const heads = [...String(notes).matchAll(re)];
        if (!heads.length) return String(notes).slice(0, 1500);
        const parts = heads.map((m, i) => ({ v: m[1], text: String(notes).slice(m.index, i + 1 < heads.length ? heads[i + 1].index : undefined).trim() }));
        return parts.filter(p => compareVersions(p.v, from) > 0 && compareVersions(p.v, to) <= 0).map(p => p.text).join('\n\n');
    }

    function showUpdateModal(info) {
        const mandatory = info.minVersion && compareVersions(APP_VERSION, info.minVersion) < 0;
        $('update-title').textContent = mandatory ? 'Tenés que actualizar' : 'Hay una versión nueva';
        $('update-text').innerHTML = `Está disponible la versión <strong>${escapeHTML(info.version)}</strong>. Vos tenés la <strong>${escapeHTML(APP_VERSION)}</strong>.` +
            (mandatory ? '<br>Esta versión ya no funciona bien: actualizá para seguir usándola.' : '');
        const notes = $('update-notes');
        const mine = info.notes ? notesSince(info.notes, APP_VERSION, info.version) : '';
        notes.textContent = mine;
        notes.classList.toggle('hidden', !mine);
        $('btn-update-later').classList.toggle('hidden', !!mandatory);
        const direct = /\.exe(\?|$)/i.test(info.url || '');
        $('btn-update-go').innerHTML = direct ? '<i class="fa-solid fa-download"></i> Descargar e instalar' : '<i class="fa-solid fa-download"></i> Descargar actualización';
        $('update-how').textContent = direct
            ? 'Se descarga el instalador. Cuando termine, cerrá StreamDonations y abrilo: se instala encima y no perdés nada.'
            : 'Descargá el instalador, cerrá StreamDonations y ejecutalo: se instala encima y no perdés nada.';
        const dlUrl = info.url || DOWNLOAD_PAGE;
        // Versión 2: se baja y se instala desde la misma app (si el aviso trae la huella del instalador)
        const inApp = !!(TAURI && direct && /^[0-9a-f]{64}$/.test(info.sha256 || ''));
        $('btn-update-browser').classList.toggle('hidden', !inApp);
        $('update-progress').classList.add('hidden');
        if (inApp) {
            $('btn-update-go').innerHTML = '<i class="fa-solid fa-rotate"></i> Actualizar ahora';
            $('btn-update-go').disabled = false;
            $('update-how').textContent = 'Se baja y se instala sola en unos segundos. La app se cierra y se vuelve a abrir actualizada; no perdés nada.';
        }
        const browserDownload = () => {
            window.open(dlUrl, '_blank', 'noopener');
            if (TAURI) {
                // Versión 2: la descarga se abre en el navegador que usás siempre
                $('update-how').innerHTML = '<strong>Se abrió tu navegador para descargar el instalador.</strong> Cuando termine, abrilo: se instala encima, la app se cierra sola y no perdés nada.<br>' +
                    '¿No se abrió? <button type="button" class="btn btn-outline btn-sm" id="btn-update-copy"><i class="fa-solid fa-copy"></i> Copiar link de descarga</button>';
                $('btn-update-copy').addEventListener('click', () => {
                    navigator.clipboard.writeText(dlUrl).then(() => showToast('Link copiado: pegalo en tu navegador', 'success'))
                        .catch(() => { window.prompt('Copiá el link:', dlUrl); });
                });
                return;
            }
            // La app corre en su propio Chrome: la descarga se abre ahí, no en tu navegador de siempre
            $('update-how').innerHTML = '<strong>Se abrió una ventana de Chrome para descargar.</strong> La descarga está en la flecha <i class="fa-solid fa-download"></i> de arriba a la derecha de esa ventana. ' +
                'Si Chrome avisa que el archivo "no se descarga habitualmente", tocá los tres puntitos y elegí <strong>Conservar</strong>. ' +
                'Cuando termine, cerrá StreamDonations y abrí el instalador (también queda en tu carpeta Descargas).<br>' +
                '¿Preferís bajarlo con tu navegador? <button type="button" class="btn btn-outline btn-sm" id="btn-update-copy"><i class="fa-solid fa-copy"></i> Copiar link de descarga</button>';
            $('btn-update-copy').addEventListener('click', () => {
                navigator.clipboard.writeText(dlUrl).then(() => showToast('Link copiado: pegalo en tu navegador', 'success'))
                    .catch(() => { window.prompt('Copiá el link:', dlUrl); });
            });
        };
        $('btn-update-browser').onclick = () => { $('btn-update-browser').classList.add('hidden'); browserDownload(); };
        $('btn-update-go').onclick = () => {
            if (!inApp) { browserDownload(); return; }
            const go = $('btn-update-go'), later = $('btn-update-later');
            go.disabled = true; later.disabled = true;
            $('update-progress').classList.remove('hidden');
            $('update-progress-fill').style.width = '0%';
            $('update-progress-text').textContent = 'Bajando…';
            const offs = [];
            const cleanup = () => offs.forEach(f => { try { f(); } catch (e) {} });
            TAURI.event.listen('update-progress', ev => {
                const p = ev.payload || {};
                const pct = p.total ? Math.min(100, Math.round(p.done / p.total * 100)) : 0;
                $('update-progress-fill').style.width = pct + '%';
                $('update-progress-text').textContent = p.total && p.done >= p.total ? 'Instalando… la app se va a cerrar y volver a abrir sola.' : `Bajando… ${pct}% (${(p.done / 1048576).toFixed(1)} MB)`;
            }).then(f => offs.push(f));
            TAURI.event.listen('update-ready', () => { $('update-progress-text').textContent = 'Instalando… la app se va a cerrar y volver a abrir sola.'; }).then(f => offs.push(f));
            TAURI.event.listen('update-error', ev => {
                cleanup();
                go.disabled = false; later.disabled = false;
                $('update-progress').classList.add('hidden');
                $('update-how').textContent = 'No se pudo actualizar desde la app (' + String(ev.payload || '').slice(0, 120) + '). Probá de nuevo o bajalo con tu navegador.';
                $('btn-update-browser').classList.remove('hidden');
            }).then(f => offs.push(f));
            TAURI.core.invoke('update_install', { url: dlUrl, sha256: info.sha256 }).catch(err => {
                cleanup();
                go.disabled = false; later.disabled = false;
                $('update-progress').classList.add('hidden');
                $('update-how').textContent = 'No se pudo actualizar desde la app (' + String(err).slice(0, 120) + '). Bajalo con tu navegador.';
                $('btn-update-browser').classList.remove('hidden');
            });
        };
        const extra = $('update-extra-link');
        if (info.linkUrl) {
            extra.href = info.linkUrl;
            extra.textContent = info.linkText || info.linkUrl;
            extra.classList.remove('hidden');
        } else {
            extra.classList.add('hidden');
        }
        $('btn-update-later').onclick = () => {
            $('modal-update').classList.add('hidden');
            try { sessionStorage.setItem('sd_update_later', info.version); } catch (e) {}
        };
        // Si el tutorial está abierto, el aviso de versión nueva espera a que termine
        const showWhenFree = () => {
            if (!$('tour').classList.contains('hidden')) { setTimeout(showWhenFree, 1000); return; }
            // En pleno directo no salta la ventana: queda un botoncito arriba y se muestra cuando termina
            if (isLiveNow()) {
                const pill = $('update-pill');
                pill.classList.remove('hidden');
                pill.onclick = () => { pill.classList.add('hidden'); $('modal-update').classList.remove('hidden'); };
                setTimeout(showWhenFree, 60000);
                return;
            }
            $('update-pill').classList.add('hidden');
            $('modal-update').classList.remove('hidden');
        };
        showWhenFree();
    }

    function fetchVersionFile(url) {
        return fetch(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' })
            .then(r => r.ok ? r.text() : Promise.reject(r.status));
    }
    function checkForUpdate() {
        if (!UPDATE_URL) return;
        // Solo el archivo que publica el proyecto (ya no el respaldo viejo que se editaba a mano: una puerta menos)
        fetchVersionFile(UPDATE_URL)
            .then(txt => {
                let info;
                try { info = JSON.parse(txt); } catch (e) { info = { version: txt.trim().split(/\s+/)[0] }; }
                if (!info || !/^v?\d+(\.\d+){0,2}(-[0-9A-Za-z.]+)?$/.test(String(info.version || '').trim())) return;
                info.version = String(info.version).trim().replace(/^v/i, '');
                // Solo se descarga desde las publicaciones oficiales del proyecto en GitHub
                if (info.url && !/^https:\/\/github\.com\/Chatran666\/streamdonations\//i.test(String(info.url))) info.url = '';
                info.linkUrl = /^https:\/\//i.test(info.linkUrl || '') ? String(info.linkUrl) : '';
                info.linkText = info.linkText ? String(info.linkText).slice(0, 80) : '';
                info.notes = info.notes ? String(info.notes).slice(0, 40000) : '';
                info.sha256 = /^[0-9a-f]{64}$/i.test(String(info.sha256 || '')) ? String(info.sha256).toLowerCase() : '';
                if (compareVersions(info.version, APP_VERSION) <= 0) return;
                const mandatory = info.minVersion && compareVersions(APP_VERSION, info.minVersion) < 0;
                let later = '';
                try { later = sessionStorage.getItem('sd_update_later') || ''; } catch (e) {}
                if (!mandatory && later === info.version) return;
                showUpdateModal(info);
            })
            .catch(() => {}); // sin internet: no molesta
    }
    // ==========================================================================
    // TUTORIAL DE LA PRIMERA VEZ (resalta cada botón y explica para qué sirve)
    // ==========================================================================
    const TOUR = [
        { target: null, icon: 'fa-hand-sparkles', title: '¡Bienvenido a StreamDonations!',
          text: 'Te muestro en 6 pasos lo básico: qué es esta lista, dónde prender el sonido y la voz, los filtros y cómo conectar tu cuenta para que lleguen las donaciones.' },
        { target: '#obs-embed', title: 'Lo que ves es lo que ve tu público',
          text: 'Esta lista es <strong>igual a tu directo</strong>. Click en una donación: se abre en grande y se destaca en OBS. Con la rueda o la barra destacás de a una. Los botoncitos de arriba de cada tarjeta (guardar, usuario, abrir) son solo para vos.' },
        { target: '#btn-toggle-sound', title: 'Sonido de alerta',
          text: 'Viene <strong>apagado</strong>. Tocá este botón para que suene un aviso con cada donación. El tipo de sonido y el volumen se eligen en Opciones → Sonido y voz.' },
        { target: '#btn-toggle-tts', title: 'Lectura en voz alta',
          text: 'También viene <strong>apagada</strong>. Prendela acá para que la app lea el nombre, el monto y el mensaje. La voz, la velocidad y desde qué monto se lee están en Opciones → Sonido y voz.' },
        { target: '#btn-open-settings', title: 'Filtros y atajos',
          text: 'En <strong>Opciones → Filtros</strong> cargás palabras prohibidas (se tapan en OBS y la voz las saltea) y usuarios bloqueados. Los atajos de teclado vienen apagados: se prenden en Opciones → Programa.' },
        { target: '#btn-open-settings', title: 'Conectá tu cuenta', final: true,
          text: 'Lo más importante: en <strong>Opciones → Conexión</strong> pegás el <strong>JWT Token de StreamElements</strong> de cada canal (YouTube, Kick, Twitch). Las donaciones de Ceneka entran por el canal que vinculaste en ceneka.net. Si no sabés dónde está el token, mirá la <a href="AYUDA.html" target="_blank" class="help-link">guía paso a paso</a>.' }
    ];
    let tourIdx = 0;
    function tourPlace() {
        const st = TOUR[tourIdx];
        const spot = $('tour-spot'), card = $('tour-card');
        const el = st.target ? document.querySelector(st.target) : null;
        const r = el && el.offsetParent !== null ? el.getBoundingClientRect() : null;
        if (!r) {
            spot.style.cssText = 'left:50%;top:40%;width:0;height:0;';
            card.style.left = Math.max(16, (innerWidth - card.offsetWidth) / 2) + 'px';
            card.style.top = Math.max(16, (innerHeight - card.offsetHeight) / 2) + 'px';
            card.classList.remove('has-arrow');
            return;
        }
        const pad = 6;
        spot.style.cssText = `left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px;`;
        const cw = card.offsetWidth, ch = card.offsetHeight;
        let left = r.left + r.width / 2 - cw / 2;
        left = Math.min(Math.max(16, left), innerWidth - cw - 16);
        let top = r.bottom + 16;
        if (top + ch > innerHeight - 16) top = Math.max(16, r.top - ch - 16);
        card.style.left = left + 'px'; card.style.top = top + 'px';
        card.classList.add('has-arrow');
        card.style.setProperty('--arrow-x', Math.min(Math.max(20, r.left + r.width / 2 - left), cw - 20) + 'px');
        card.classList.toggle('arrow-bottom', top < r.top);
    }
    function tourShow(i) {
        tourIdx = Math.max(0, Math.min(TOUR.length - 1, i));
        const st = TOUR[tourIdx];
        $('tour-step').textContent = `Paso ${tourIdx + 1} de ${TOUR.length}`;
        $('tour-title').textContent = st.title;
        $('tour-text').innerHTML = st.text;
        $('tour-prev').classList.toggle('hidden', tourIdx === 0);
        $('tour-next').innerHTML = st.final ? '<i class="fa-solid fa-plug"></i> Ir a Conexión' : 'Siguiente <i class="fa-solid fa-chevron-right"></i>';
        $('tour').classList.remove('hidden');
        requestAnimationFrame(tourPlace);
    }
    function tourEnd(goConnection) {
        $('tour').classList.add('hidden');
        state.settings.tutorialDone = true;
        state.settings.hideWelcome = true; // el tutorial ya explica dónde se conecta
        persistSettings();
        if (goConnection) {
            $('btn-open-settings').click();
            setTimeout(() => { const t = document.querySelector('.settings-tab[data-pane="conexion"]'); if (t) t.click(); }, 50);
        }
    }
    $('tour-next').addEventListener('click', () => { if (TOUR[tourIdx].final) tourEnd(true); else tourShow(tourIdx + 1); });
    $('tour-prev').addEventListener('click', () => tourShow(tourIdx - 1));
    $('tour-skip').addEventListener('click', () => tourEnd(false));
    window.addEventListener('resize', () => { if (!$('tour').classList.contains('hidden')) tourPlace(); });
    document.addEventListener('keydown', (e) => {
        if ($('tour').classList.contains('hidden')) return;
        if (e.key === 'Escape') tourEnd(false);
        else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); $('tour-next').click(); }
        else if (e.key === 'ArrowLeft') tourShow(tourIdx - 1);
    }, true);
    $('btn-replay-tour').addEventListener('click', () => { closeSettings(); setTimeout(() => tourShow(0), 200); });
    function maybeShowTour() {
        if (state.settings.tutorialDone || hasAnyConnection()) return false;
        if (!$('modal-update').classList.contains('hidden')) { setTimeout(maybeShowTour, 1500); return true; }
        tourShow(0);
        return true;
    }

    // Bienvenida: si todavía no hay ninguna conexión cargada, explica dónde se cargan
    function hasAnyConnection() {
        return (state.settings.seChannels || []).some(c => String(c.token || '').trim()) || !!String(state.settings.slToken || '').trim();
    }
    function maybeShowWelcome() {
        if (maybeShowTour()) return;
        if (hasAnyConnection() || state.settings.hideWelcome) return;
        if (!$('modal-update').classList.contains('hidden')) { setTimeout(maybeShowWelcome, 1500); return; }
        $('modal-welcome').classList.remove('hidden');
    }
    function closeWelcome() {
        if ($('welcome-dont-show').checked) { state.settings.hideWelcome = true; persistSettings(); }
        $('modal-welcome').classList.add('hidden');
    }
    $('btn-welcome-later').addEventListener('click', closeWelcome);
    $('btn-welcome-go').addEventListener('click', () => {
        closeWelcome();
        $('btn-open-settings').click();
        setTimeout(() => { const t = document.querySelector('.settings-tab[data-pane="conexion"]'); if (t) t.click(); }, 50);
    });
    setTimeout(maybeShowWelcome, 1200);

    setTimeout(checkForUpdate, 2500);
    setInterval(checkForUpdate, 6 * 60 * 60 * 1000); // y cada 6 horas si la app queda abierta

    function applyTopDonorVisibility() {
        const card = document.querySelector('.top-donor-stat');
        if (card) card.classList.toggle('hidden', state.settings.showTopDonor !== true);
    }
    applyTopDonorVisibility();

    // Íconos del encabezado: el texto del globito (title) pasa a un globito propio que aparece al instante
    (function headerTips() {
        const btns = document.querySelectorAll('.header-actions button[title]');
        const move = b => { let t = b.getAttribute('title'); if (t == null) return; if (window.SDi18n) t = window.SDi18n.t(t); b.dataset.tip = t; b.setAttribute('aria-label', t); b.removeAttribute('title'); };
        btns.forEach(b => { move(b); new MutationObserver(() => move(b)).observe(b, { attributes: true, attributeFilter: ['title'] }); });
    })();
    // Si los contadores de arriba no entran en una fila (por ejemplo 5 plataformas en 1366 px), se achican
    var statsSqueeze = false, statsCountOnly = false;
    function fitStatsRow() {
        const c = document.querySelector('.stats-container');
        if (!c || statsSqueeze) return;
        const cards = Array.from(c.querySelectorAll('.stat-card')).filter(x => x.offsetParent);
        if (cards.length < 2) return;
        if (cards.some(x => x.offsetTop !== cards[0].offsetTop)) { statsSqueeze = true; c.classList.add('stats-squeeze'); updateStats(); }
    }
    // Algo de al lado cambia de tamaño (por ejemplo aparece "Actualización"): se vuelve a medir
    if (window.ResizeObserver) { const sc0 = document.querySelector('.stats-container'); if (sc0) new ResizeObserver(() => requestAnimationFrame(fitStatsRow)).observe(sc0); }
    { let rzs = 0; window.addEventListener('resize', () => { clearTimeout(rzs); rzs = setTimeout(() => {
        const c = document.querySelector('.stats-container'); if (!c) return;
        statsSqueeze = false; statsCountOnly = false; c.classList.remove('stats-squeeze'); updateStats();
    }, 200); }); }
    function updateStats() {
        const real = state.donations.filter(d => !d.isTest);
        const tests = state.donations.filter(d => d.isTest);
        // Si todavía no hay donaciones reales, las estadísticas usan las de prueba (marcadas "prueba")
        const onlyTests = real.length === 0 && tests.length > 0;
        const base = onlyTests ? tests : real;
        const tag = onlyTests ? ' (prueba)' : '';

        const readCount = state.donations.filter(d => d.isRead).length;
        if (els.badgeReadCount) els.badgeReadCount.textContent = readCount;
        const savedCountEl = document.getElementById('badge-saved-count');
        if (savedCountEl) savedCountEl.textContent = state.donations.filter(d => d.saved).length;

        const pending = list => list.filter(d => !d.isRead).length;
        const money = list => formatSummary(summarize(list.filter(d => base.includes(d))));

        // En modo compacto queda solo el número (y el monto si se muestran montos); el nombre va en el globito
        // Ventana angosta: también queda solo el número, para que entren en una fila
        const compact = state.settings.statsMode === 'compact' || window.innerWidth <= 1240 || statsSqueeze;
        // Montos muy grandes en los contadores chicos: "$111,3 M" (el monto completo queda en el globito)
        const shortMoney = s => String(s).replace(/\d[\d.,]*\d|\d/g, m => {
            const n = parseFloat(m.replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.'));
            if (!isFinite(n) || n < 1e6) return m;
            return (n >= 1e9 ? (n / 1e9).toFixed(1) + ' B' : (n / 1e6).toFixed(1) + ' M').replace('.', ',').replace(',0 ', ' ');
        });
        const statText = list => compact
            ? (state.showAmounts && !statsCountOnly ? `${pending(list)} · ${shortMoney(money(list))}` : `${pending(list)}`)
            : (state.showAmounts ? `${pending(list)} pend. · ${money(list)}${tag}` : `${pending(list)} mensajes`);
        els.totalAmount.textContent = statText(state.donations);
        activePlatforms().forEach(k => {
            const el = platformStatEls[k];
            if (!el) return;
            const list = state.donations.filter(d => platformKey(d.platform) === k);
            el.textContent = statText(list);
        });
        document.querySelectorAll('.stats-container .stat-card').forEach(c => {
            const l = c.querySelector('.stat-label'), v = c.querySelector('.stat-value');
            c.title = l && v ? l.textContent.trim() + ': ' + v.textContent : '';
        });
        // El globito lleva el monto completo
        if (compact && state.showAmounts) {
            const full = (el, list) => { const card = el && el.closest('.stat-card'); if (card) { const l = card.querySelector('.stat-label'); card.title = (l ? l.textContent.trim() + ': ' : '') + `${pending(list)} pendientes · ${money(list)}`; } };
            full(els.totalAmount, state.donations);
            activePlatforms().forEach(k => full(platformStatEls[k], state.donations.filter(d => platformKey(d.platform) === k)));
        }
        fitStatsRow();
        // Si ni así entran, queda solo la cantidad (el monto completo sigue en el globito)
        if (compact && state.showAmounts && !statsCountOnly) {
            const cut = Array.from(document.querySelectorAll('.stats-container .stat-card .stat-value')).some(v => v.offsetParent && v.scrollWidth > v.clientWidth + 1);
            if (cut) { statsCountOnly = true; updateStats(); return; }
        }

        const top = topDonors(base, 1)[0];
        if (top) {
            els.topDonor.textContent = (state.showAmounts ? `${top.nick} (${formatSummary(top.sum)})` : top.nick) + tag;
            els.topDonor.title = onlyTests
                ? 'Calculado con donaciones de prueba. Cuando llegue la primera donación real, las pruebas dejan de contar.'
                : 'Quien más donó en total';
        } else {
            els.topDonor.textContent = '-';
            els.topDonor.title = '';
        }
    }

    // --- MODAL VISTA EN GRANDE (FOCUS MODAL) ---
    window.openFocusModal = function(id) {
        const item = state.donations.find(d => d.id === id);
        if (!item) return;
        setUiFreeze(true);
        mirrorFocus(item.isRead && item.id !== heldReadId ? null : item.id);

        state.activeFocusId = id;
        // Desde tu lista personal (buscar, leídas, guardadas): botón para mostrarla en el directo
        { const sb = $('btn-focus-show'); if (sb) sb.classList.toggle("hidden", !personalView()); }

        els.focusNick.textContent = panelNick(item.nick);
        { const old = document.getElementById('focus-rank'); if (old) old.remove();
          const rb = rankBadgeHTML(rankFor(item.nick, 'panel', item.isTest));
          if (rb) { els.focusNick.insertAdjacentHTML('afterend', rb); els.focusNick.nextElementSibling.id = 'focus-rank'; } }
        // Rango dado a mano (si hay rangos "a mano" creados)
        const rs = $('focus-rank-select');
        if (rs) {
            const manual = (state.settings.ranks || []).map((r, i) => ({ r, i })).filter(x => x.r.mode === 'manual');
            const show = !!state.settings.ranksEnabled && manual.length > 0;
            rs.classList.toggle('hidden', !show);
            if (show) {
                const key = nickKey(item.nick);
                const cur = item.isTest ? manual.find(x => x.i === testBox.ranks.get(key)) : manual.find(x => manualUsers(x.r).has(key));
                rs.innerHTML = '<option value="-1">Sin rango a mano</option>' + manual.map(x => `<option value="${x.i}">${escapeHTML(x.r.name)}</option>`).join('');
                rs.value = cur ? String(cur.i) : '-1';
            }
        }
        const bb = $('btn-focus-block');
        if (bb) {
            if (bb.dataset.sure === '1' && bb.dataset.orig) { bb.innerHTML = bb.dataset.orig; bb.dataset.sure = ''; bb.classList.remove('confirm'); }
            const blk = isBlocked(item.nick, item.isTest);
            bb.querySelector('span').textContent = blk ? 'Desbloquear' : 'Bloquear';
            bb.classList.toggle('is-blocked', blk);
        }
        els.focusAmount.textContent = item.formattedAmount;
        els.focusAmount.style.color = amountColor(item, 'panel');
        els.focusMessage.innerHTML = item.message ? `"${messageHTML(item.message)}"` : '(Sin mensaje)';
        
        els.focusAvatar.innerHTML = item.avatar 
            ? `<img src="${item.avatar}" style="width:100%;height:100%;border-radius:50%">` 
            : escapeHTML(firstGrapheme(panelNick(item.nick)));

        const pInfo = platformInfo(item.platform);
        els.focusPlatformTag.className = `platform-tag ${platformKey(item.platform)}`;
        els.focusPlatformTag.innerHTML = `<i class="${pInfo.icon}"></i> ${pInfo.label.toUpperCase()}`;
        els.focusCardBody.style.setProperty('--focus-accent', pInfo.color);

        updateFocusSaveBtn(item);
        els.btnFocusToggleRead.innerHTML = item.isRead 
            ? `<i class="fa-solid fa-arrow-rotate-left"></i> Restaurar a pendientes` 
            : `<i class="fa-solid fa-check-circle ico-check"></i>${EYE_SVG} Marcar como Leído`;

        els.modalFocus.classList.remove('hidden');
    };

    function updateFocusSaveBtn(item) {
        const b = $('btn-focus-save'); if (!b || !item) return;
        b.dataset.id = item.id;
        b.classList.toggle('is-saved', !!item.saved);
        b.innerHTML = item.saved ? '<i class="fa-solid fa-bookmark"></i> <span>Guardada</span>' : '<i class="fa-regular fa-bookmark"></i> <span>Guardar</span>';
    }

    window.closeFocusModal = function() {
        els.modalFocus.classList.add('hidden');
        setUiFreeze(uiBusy());
        state.activeFocusId = null;
        mirrorFocus(!personalView() && state.obsFocusId ? state.obsFocusId : null); // la destacada sigue destacada en el directo
    };

    els.btnCloseFocus.addEventListener('click', window.closeFocusModal);

    $('focus-rank-select').addEventListener('change', (e) => {
        const item = state.donations.find(d => d.id === state.activeFocusId);
        if (!item) return;
        const idx = parseInt(e.target.value);
        setManualRank(item.nick, idx, item.isTest);
        rankCache.key = '';
        render();
        refreshOverlayMessages();
        const r = (state.settings.ranks || [])[idx];
        showToast(r ? `${escapeHTML(item.nick)} ahora es ${escapeHTML(r.name)}` : `${escapeHTML(item.nick)} ya no tiene rango a mano`, 'success');
        const rb = rankBadgeHTML(rankFor(item.nick, 'panel', item.isTest));
        const old = document.getElementById('focus-rank'); if (old) old.remove();
        if (rb) { els.focusNick.insertAdjacentHTML('afterend', rb); els.focusNick.nextElementSibling.id = 'focus-rank'; }
    });

    $('btn-focus-block').addEventListener('click', (e) => {
        const item = state.donations.find(d => d.id === state.activeFocusId);
        if (!item) return;
        // Bloquear pide un segundo toque (desbloquear no)
        if (!isBlocked(item.nick, item.isTest) && !confirmTwice(e.currentTarget, '¿Seguro? Tocá de nuevo para bloquear')) return;
        toggleBlockUser(item.nick, item.isTest);
        window.closeFocusModal();
    });
    // Bloquear o desbloquear a alguien (desde la donación en grande o desde el menú del nombre)
    function toggleBlockUser(nick, test) {
        const item = { nick };
        const on = !isBlocked(item.nick, test);
        const k = nickKey(item.nick);
        if (test) { if (on) testBox.blocked.add(k); else testBox.blocked.delete(k); saveTestBox(); }
        else setBlocked(item.nick, on);
        let hidden = 0;
        state.donations.forEach(d => {
            if (!!d.isTest !== !!test || nickKey(d.nick) !== k) return;
            if (on) {
                d.blocked = true;
                if (!d.isRead) { d.isRead = true; dismissOverlayAlert(d.id); hidden++; }
            } else delete d.blocked;
        });
        saveDonationsToStorage();
        render();
        if (test) showToast(on ? `${escapeHTML(item.nick)} bloqueado solo en la prueba (se borra con las pruebas)` : `${escapeHTML(item.nick)} desbloqueado (prueba)`, 'info');
        else showToast(on ? `${escapeHTML(item.nick)} bloqueado${hidden ? ` (${hidden} pendiente${hidden > 1 ? 's' : ''} pasaron a Leídos)` : ''}. Para desbloquearlo: Opciones → Filtros → Usuarios bloqueados.`
                     : `${escapeHTML(item.nick)} desbloqueado`, 'info');
    }

    // ---- Menú rápido al tocar el nombre de alguien en el panel ----
    function openUserMenu(id, anchor, cardMenu) {
        const item = state.donations.find(d => d.id === id);
        const menu = $('user-menu');
        if (!item || !menu) return;
        const key = nickKey(item.nick);
        const test = !!item.isTest;
        const mine = state.donations.filter(d => !!d.isTest === test && nickKey(d.nick) === key);
        const total = mine.reduce((a, d) => a + (toARS(d) || 0), 0);
        const blk = isBlocked(item.nick, test);
        const manual = (state.settings.ranks || []).map((r, i) => ({ r, i })).filter(x => x.r.mode === 'manual');
        const cur = test ? manual.find(x => x.i === testBox.ranks.get(key)) : manual.find(x => manualUsers(x.r).has(key));
        const rk = rankFor(item.nick, 'panel', item.isTest);
        menu.innerHTML = `
            ${cardMenu ? `<button type="button" class="um-btn" id="um-big"><i class="fa-solid fa-expand"></i> Ver en grande</button>
            <button type="button" class="um-btn" id="um-save"><i class="${item.saved ? 'fa-solid' : 'fa-regular'} fa-bookmark"></i> ${item.saved ? 'Quitar de guardadas' : 'Guardar'}</button>
            <hr class="um-sep">` : ''}
            <div class="um-head"><strong>${escapeHTML(item.nick)}</strong>${rankBadgeHTML(rk)}</div>
            <div class="um-stats">${mine.length} donaci${mine.length === 1 ? 'ón' : 'ones'}${test ? ' de prueba' : ''} · ${formatMoney(Math.round(total), 'LOCAL')} en total</div>
            ${test ? '<p class="um-test-note"><i class="fa-solid fa-flask"></i> Prueba: lo que hagas acá no toca tus rangos ni bloqueos de verdad y se borra junto con las donaciones de prueba.</p>' : ''}
            <label class="um-row"><span><i class="fa-solid fa-crown"></i> Rango a mano</span>
                <select id="um-rank">${manual.length ? '<option value="-1">Ninguno</option>' + manual.map(x => `<option value="${x.i}"${cur && cur.i === x.i ? ' selected' : ''}>${escapeHTML(x.r.name)}</option>`).join('') : '<option value="-1">Creá uno en Opciones → Diseño → Destacar</option>'}</select></label>
            ${!state.settings.ranksEnabled && manual.length ? '<small class="pane-note">Los rangos están apagados en Opciones → Diseño → Destacar.</small>' : ''}
            ${state.settings.featOn && !test ? `<button type="button" class="um-btn" id="um-feat"><i class="fa-solid fa-star"></i> ${(item.mailH ? (state.settings.featMails || []).some(x => x.h === item.mailH) : (state.settings.featUsers || []).some(n => nickKey(n) === key)) ? 'Quitar de Destacadas' : 'Mandar siempre a Destacadas'}</button>` : ''}
            <button type="button" class="um-btn" id="um-filter"><i class="fa-solid fa-magnifying-glass"></i> Ver sus donaciones</button>
            <button type="button" class="um-btn${blk ? '' : ' danger'}" id="um-block"><i class="fa-solid fa-user-slash"></i> ${blk ? 'Desbloquear' : 'Bloquear'}</button>`;
        if (menu.parentElement !== document.body) document.body.appendChild(menu);
        menu.classList.remove('hidden');
        window.__umOpenedAt = Date.now();
        setUiFreeze(true);
        const r = anchor.getBoundingClientRect(), w = menu.offsetWidth, h = menu.offsetHeight;
        menu.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
        menu.style.top = (r.bottom + h + 8 < innerHeight ? r.bottom + 6 : Math.max(8, r.top - h - 6)) + 'px';
        menu.dataset.id = id;
        const rs = $('um-rank');
        if (rs) rs.addEventListener('change', () => {
            const idx = parseInt(rs.value);
            if (!manual.length) return;
            setManualRank(item.nick, idx, test);
            rankCache.key = '';
            render(); refreshOverlayMessages();
            const rr = (state.settings.ranks || [])[idx];
            showToast((rr ? `${escapeHTML(item.nick)} ahora es ${escapeHTML(rr.name)}` : `${escapeHTML(item.nick)} ya no tiene rango a mano`) + (test ? ' (prueba)' : ''), 'success');
            closeUserMenu();
        });
        const ft = $('um-feat');
        if (ft) ft.addEventListener('click', () => { toggleFeatUser(item.nick, item); closeUserMenu(); });
        const fb = $('um-filter');
        if (fb) fb.addEventListener('click', () => { els.inputSearch.value = item.nick; state.filter.search = item.nick; render(); closeUserMenu(); els.inputSearch.focus(); });
        const bb = $('um-block');
        if (bb) bb.addEventListener('click', (e) => {
            e.stopPropagation();
            // Bloquear pide confirmación: primer toque avisa, segundo toque bloquea (desbloquear no la pide)
            if (!blk && bb.dataset.sure !== '1') {
                bb.dataset.sure = '1';
                bb.classList.add('confirm');
                bb.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> ¿Seguro? Tocá de nuevo para bloquear';
                setTimeout(() => { if (bb.isConnected && bb.dataset.sure === '1') { bb.dataset.sure = ''; bb.classList.remove('confirm'); bb.innerHTML = '<i class="fa-solid fa-user-slash"></i> Bloquear'; } }, 4000);
                return;
            }
            toggleBlockUser(item.nick, test); closeUserMenu();
        });
        const ub = $('um-big');
        if (ub) ub.addEventListener('click', () => { closeUserMenu(); window.openFocusModal(item.id); });
        const us = $('um-save');
        if (us) us.addEventListener('click', () => { window.toggleSavedState(item.id); closeUserMenu(); });
    }
    function closeUserMenu() { const m = $('user-menu'); if (m && !m.classList.contains('hidden')) { m.classList.add('hidden'); setUiFreeze(uiBusy()); } }
    window.addEventListener('blur', () => setTimeout(() => { if (document.activeElement && document.activeElement.id === 'obs-embed-frame') closeUserMenu(); }, 0)); // click dentro de la vista
    document.addEventListener('click', (e) => { if (!e.target.closest('#user-menu') && !e.target.closest('[data-act="user"]')) closeUserMenu(); });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeUserMenu();
        const t = e.target.closest && e.target.closest('.user-link');
        if (t && e.key === 'Enter') { e.preventDefault(); openUserMenu(t.dataset.id, t); }
    });

    // "Mostrar en el directo": la vuelve a poner en pantalla (si ya estaba leída) y la destaca para tu público
    { const sb = $('btn-focus-show'); if (sb) sb.addEventListener('click', () => {
        const id = state.activeFocusId; const item = state.donations.find(d => d.id === id); if (!item) return;
        window.closeFocusModal();
        if (item.isRead) window.toggleReadState(id); // vuelve a pendientes y entra a OBS
        if (state.filter.platform !== 'all' && platformKey(item.platform) !== state.filter.platform) { state.filter.platform = 'all'; const sp = $('select-platform'); if (sp) sp.value = 'all'; }
        if ((state.filter.minAmount || 0) > 0) { state.filter.minAmount = 0; const mi = $('input-min-amount'); if (mi) mi.value = ''; }
        leavePersonalView();
        setTimeout(() => { mirrorToObs(); state.activeFocusId = id; mirrorFocus(id); }, 700);
        showToast(`Mostrando a ${escapeHTML(item.nick)} en el directo`, 'success');
    }); }

    els.btnFocusSpeak.addEventListener('click', () => {
        if (state.activeFocusId) {
            window.speakCardMessage(state.activeFocusId);
        }
    });

    els.btnFocusToggleRead.addEventListener('click', () => {
        if (state.activeFocusId) {
            window.toggleReadState(state.activeFocusId);
            window.closeFocusModal();
        }
    });

    // --- Global Exposed Functions for Inline Handlers ---
    window.toggleReadState = function(id) {
        const item = state.donations.find(d => d.id === id);
        if (item) {
            item.isRead = !item.isRead;
            if (item.isRead) {
                if (heldReadId === id) heldReadId = null;
                dismissOverlayAlert(id);
            } else pushToOverlay(item); // restaurada: vuelve a aparecer en OBS
            saveDonationsToStorage();
            render();
            if (!item.isRead) showToast('Chat restaurado a pendientes', 'info'); // al marcar leída no hace falta cartel: la tarjeta se va
        }
    };

    window.toggleSavedState = function(id) {
        const item = state.donations.find(d => d.id === id);
        if (!item) return;
        if (item.saved) delete item.saved; else item.saved = true;
        saveDonationsToStorage();
        render();
        if (state.activeFocusId === id) updateFocusSaveBtn(item);
        showToast(item.saved ? 'Guardada. La encontrás en "Guardados"' : 'Quitada de Guardados', item.saved ? 'success' : 'info');
    };

    window.speakCardMessage = function(id) {
        const item = state.donations.find(d => d.id === id);
        if (item) {
            initAudioContext();
            speakDonation(item, true, true);
        }
    };

    window.deleteCard = function(id) {
        state.donations = state.donations.filter(d => d.id !== id);
        if (state.activeFocusId === id) window.closeFocusModal();
        dismissOverlayAlert(id);
        saveDonationsToStorage();
        render();
    };

    window.postDonation = function(donationData) {
        addDonation(donationData);
    };

    // --- Escucha de Donaciones desde la Extensión, Webhooks y Modo OBS ---
    // Solo se aceptan mensajes de la ventana "Modo OBS" que abrió este panel
    // Pantallas de OBS que maneja el panel directo: la ventana "Modo OBS" y la "Vista OBS" de adentro de la app
    function embedWin() { const f = document.getElementById('obs-embed-frame'); return f && f.dataset.loaded && f.contentWindow ? f.contentWindow : null; }
    function overlayAny() { return !!((state.overlayWindow && !state.overlayWindow.closed) || embedWin()); }
    // skipEmbedSource: no le devuelve el mensaje a la pantalla que lo mandó
    function overlayPost(msg, skipSender) {
        if (state.overlayWindow && !state.overlayWindow.closed && !(skipSender && lastOverlaySender === state.overlayWindow)) { try { state.overlayWindow.postMessage(msg, '*'); } catch (e) {} }
        const w = embedWin(); if (w && !(skipSender && lastOverlaySender === w)) { try { w.postMessage(msg, '*'); } catch (e) {} }
    }
    let lastOverlaySender = null;
    function fromOverlay(event) {
        const src = event.source;
        if (!src || src === window) return false;
        if (src === state.overlayWindow || (embedWin() && src === embedWin())) { lastOverlaySender = src; return true; }
        try { return src.opener === window; } catch (e) { return false; }
    }
    function markReadFromObs(id) {
        if (id === 'all') {
            state.donations.forEach(d => { d.isRead = true; });
            saveDonationsToStorage(); render();
            showToast('Todas las donaciones marcadas como leídas desde OBS', 'info');
            return;
        }
        const item = state.donations.find(d => d.id === id);
        if (item && !item.isRead) {
            item.isRead = true;
            saveDonationsToStorage(); render();
            dismissOverlayAlert(item.id);
        }
    }
    window.addEventListener('message', (event) => {
        if (!fromOverlay(event)) return;
        if (event.data && event.data.type === 'OBS_OVERLAY_READY') {
            if (event.source !== embedWin()) state.overlayWindow = event.source;
            applyTextScales();
            if (wsSummary) try { event.source.postMessage(wsSummary, '*'); } catch (e) {}
            if (state.obsFocusId) { const src = event.source; setTimeout(() => { try { src.postMessage({ type: 'FOCUS_ALERT', id: state.obsFocusId }, '*'); } catch (e) {} }, 600); }
            console.log("📺 Ventana de Modo OBS conectada y sincronizada.");
            syncUnreadToOverlay();
        } else if (event.data && event.data.type === 'EMBED_CURSOR' && event.source === embedWin()) {
            // Tu mouse sobre la lista: el público ve una flechita en el mismo lugar (si lo prendiste)
            if (state.settings.obsCursor !== true) return;
            const n = v => Math.max(0, Math.min(1, Number(v) || 0));
            const m = event.data.hide ? { type: 'CURSOR', hide: true } : { type: 'CURSOR', id: String(event.data.id || '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80), fx: n(event.data.fx), fy: n(event.data.fy), down: !!event.data.down };
            obsWsSend(m);
            if (state.overlayWindow && !state.overlayWindow.closed) try { state.overlayWindow.postMessage(m, '*'); } catch (e) {}
        } else if (event.data && event.data.type === 'EMBED_SCROLL' && event.source === embedWin()) {
            // Donde te desplazás en la lista es donde se ve en el directo
            if (Date.now() - (window.__umOpenedAt || 0) > 400) closeUserMenu(); // si bajás la lista, el menú de una tarjeta ya no queda al lado de ella
            const m = { type: 'SCROLL_TO', id: typeof event.data.id === 'string' ? event.data.id.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80) : '', frac: Math.max(0, Math.min(1, Number(event.data.frac) || 0)), top: !!event.data.top };
            obsWsSend(m);
            if (state.overlayWindow && !state.overlayWindow.closed) try { state.overlayWindow.postMessage(m, '*'); } catch (e) {}
        } else if (event.data && event.data.type === 'EMBED_HOTKEY' && event.source === embedWin()) {
            // Teclas apretadas con el foco dentro de la vista: hacen lo mismo que en el resto de la app
            const k = String(event.data.key || '').slice(0, 12), c = String(event.data.code || '').slice(0, 16);
            document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: c, bubbles: true }));
        } else if (event.data && event.data.type === 'EMBED_ACT' && event.source === embedWin()) {
            // Botones "solo para vos" de la vista: guardar, opciones del usuario, abrir en grande
            const id = typeof event.data.id === 'string' ? event.data.id.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80) : '';
            if (!state.donations.some(d => d.id === id)) return;
            if (event.data.act === 'save') window.toggleSavedState(id);
            else if (event.data.act === 'focus') window.openFocusModal(id);
            else if (event.data.act === 'user' || event.data.act === 'menu') {
                const fr = $('obs-embed-frame').getBoundingClientRect(), r = event.data.rect || {};
                const n = v => Number.isFinite(+v) ? +v : 0;
                const box = { left: fr.left + n(r.left), right: fr.left + n(r.right), top: fr.top + n(r.top), bottom: fr.top + n(r.bottom) };
                openUserMenu(id, { getBoundingClientRect: () => box }, event.data.act === 'menu');
            }
        } else if (event.data && event.data.type === 'OBS_STEP') {
            // La que destacaste con la rueda en la ventana "Modo OBS": también en el directo
            if (state.settings.readMode !== true) return; // sin modo lectura no se destaca ninguna
            const id = typeof event.data.id === 'string' ? event.data.id.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80) : null;
            obsWsSend({ type: 'FOCUS_ALERT', id: id || null });
            overlayPost({ type: 'FOCUS_ALERT', id: id || null }); // la vista y la ventana muestran el mismo resaltado que el directo
            state.obsFocusId = state.settings.readMode === true ? (id || null) : null; paintActbar();
        } else if (event.data && event.data.type === 'OBS_FILTER') {
            shareObsFilter(event.data, 'window');
        } else if (event.data && event.data.type === 'MARK_READ') {
            if (event.data.id === 'all') {
                state.donations.forEach(d => { d.isRead = true; });
                saveDonationsToStorage();
                render();
                showToast('Todas las donaciones marcadas como leídas desde OBS', 'info');
            } else {
                const item = state.donations.find(d => d.id === event.data.id);
                if (item && !item.isRead) {
                    item.isRead = true;
                    saveDonationsToStorage();
                    render();
                    dismissOverlayAlert(item.id); // que se vaya también de las otras pantallas de OBS (ventana, Vista OBS y directo)
                }
            }
        }
    });

    if (state.obsChannel) {
        state.obsChannel.onmessage = (event) => {
            if (event.data && event.data.type === 'OBS_ALIVE') { noteObsAlive(); return; }
            if (event.data && event.data.type === 'MARK_READ') {
                if (event.data.id === 'all') {
                    state.donations.forEach(d => { d.isRead = true; });
                    saveDonationsToStorage();
                    render();
                    showToast('Todas las donaciones marcadas como leídas desde OBS', 'info');
                } else {
                    const item = state.donations.find(d => d.id === event.data.id);
                    if (item && !item.isRead) {
                        item.isRead = true;
                        saveDonationsToStorage();
                        render();
                        dismissOverlayAlert(item.id);
                    }
                }
            }
        };
    }

    // --- Real-Time Simulation Engine ---
    const sampleNames = ['Agustin_Gamer', 'MatiasStreamer', 'Lucia_01', 'Gonzalo_X', 'Sofia_Live', 'Kevin_Pro', 'Valen_Perez', 'CoscuFan', 'SpreenLover', 'Lionel_M'];
    const sampleMessages = [
        '¡Un cafecito para el directo! Seguí así crack 🔥',
        '¡Aguante la transmisión! Te banco a muerte bro 🙌',
        'Acá va mi aportecito, gracias por el entretenimiento diario 🚀',
        'Un superchat de la suerte para ganar la partida 💪',
        '¡Sos un genio! Mandale un saludo a la banda de Argentina 🇦🇷',
        '¿Podés mandar un saludo a mi hermanito Facu?',
        'Donación especial por el contenido de calidad ❤️',
        '¡Mucha suerte en el stream de hoy! ¡A romperla!'
    ];
    const sampleAmounts = [150, 350, 750, 1500, 3500, 7500, 12000];

    // Aviso arriba de "Opciones" mientras el simulador está prendido
    function updateSimIndicator() {
        const el = document.getElementById('sim-indicator');
        if (el) el.classList.toggle('hidden', !state.isSimulating);
        // Botón de Configuración → Pruebas
        const b = document.getElementById('btn-sim-toggle');
        if (b) {
            b.classList.toggle('btn-primary', !state.isSimulating); b.classList.toggle('btn-danger-solid', state.isSimulating);
            b.querySelector('i').className = state.isSimulating ? 'fa-solid fa-stop' : 'fa-solid fa-play';
            b.querySelector('span').textContent = T(state.isSimulating ? 'Detener' : 'Empezar simulación');
        }
    }
    (function () {
        const el = document.getElementById('sim-indicator');
        if (el) el.addEventListener('click', () => {
            document.getElementById('btn-open-settings').click();
            setTimeout(() => { const t = document.querySelector('.settings-tab[data-pane="pruebas"]'); if (t) t.click(); }, 50);
        });
    })();

    function startSimulation() {
        if (state.isSimulating) return;
        state.isSimulating = true;
        
        if (els.cfgToggleSim) els.cfgToggleSim.checked = true;
        showToast('Simulador en vivo activado', 'info');
        updateLiveBadge();
        updateSimIndicator();

        generateSampleDonation();

        state.simInterval = setInterval(() => {
            generateSampleDonation();
        }, state.settings.simSpeed * 1000);
    }

    // clearTests = true cuando el usuario apaga el simulador: borra todas las donaciones de prueba
    function stopSimulation(clearTests = false) {
        if (!state.isSimulating) return;
        state.isSimulating = false;
        clearInterval(state.simInterval);
        
        if (els.cfgToggleSim) els.cfgToggleSim.checked = false;
        updateLiveBadge();
        updateSimIndicator();
        if (clearTests) {
            stopAllSpeech();
            const n = clearTestDonations();
            showToast(n ? `Simulador apagado: se borraron ${n} donaciones de prueba` : 'Simulador apagado', 'info');
        } else {
            showToast('Simulador pausado', 'info');
        }
    }

    // Las donaciones de prueba no sobreviven a un reinicio: si la app se cerró (o se actualizó) con el simulador
    // prendido, al volver a abrir el simulador está apagado y no tienen que quedar pruebas sueltas
    setTimeout(() => { if (!state.isSimulating && state.donations.some(d => d.isTest)) clearTestDonations(); else if (!state.isSimulating) clearTestBox(); }, 0);

    // Borra todas las donaciones de prueba (simulador, frasquito y "Prueba a medida") del panel, la base de datos y OBS
    function clearTestDonations() {
        stopAllSpeech(); // corta cualquier lectura pendiente
        const tests = state.donations.filter(d => d.isTest);
        clearTestBox(); // bloqueos y rangos de prueba
        if (!tests.length) return 0;
        tests.forEach(d => dismissOverlayAlert(d.id));
        state.donations = state.donations.filter(d => !d.isTest);
        if (state.activeFocusId && !state.donations.some(d => d.id === state.activeFocusId)) window.closeFocusModal();
        saveDonationsToStorage();
        refreshPlatformVisibility();
        render();
        updateTestCount();
        return tests.length;
    }

    function updateTestCount() {
        const el = document.getElementById('test-count');
        if (el) el.textContent = state.donations.filter(d => d.isTest).length;
    }

    // Links de prueba: van al sitio de la plataforma de la donación (se pueden abrir de verdad).
    // De vez en cuando uno desconocido (dominio reservado para ejemplos) para ver el aviso de "Sitio no reconocido".
    const PLAT_LINK = { ceneka: 'https://ceneka.net', youtube: 'https://www.youtube.com', twitch: 'https://www.twitch.tv', kick: 'https://kick.com' };
    const UNKNOWN_LINK = 'https://premios-gratis.example.com/reclamar';
    const linkPhrases = [
        l => `Mirá esto: ${l}`,
        l => `Che, fijate ${l} y decime qué opinás`,
        l => `${l} <- pasalo en el directo!`,
        l => `Te dejo esto: ${l}. Abrazo!`
    ];

    function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
    function testLinkFor(k, allowUnknown) { return allowUnknown && Math.random() < 0.15 ? UNKNOWN_LINK : (PLAT_LINK[k] || PLAT_LINK.youtube); }
    function testCurrency(k) { return k === 'twitch' ? 'BITS' : k === 'kick' ? 'KICKS' : 'ARS'; }
    function testBigAmount(k) {
        if (k === 'twitch' || k === 'kick') return 10000;
        const min = parseFloat(state.settings.bigSoundMin) || 10000;
        return Math.max(50000, Math.ceil(min * 1.5 / 1000) * 1000);
    }
    function testNormalAmount(k) { return k === 'twitch' ? 500 : k === 'kick' ? 1000 : 1500; }

    const SIM_AMOUNTS = {
        twitch: { currency: 'BITS', amounts: [100, 300, 500, 1000, 2500, 5000] },
        kick:   { currency: 'KICKS', amounts: [100, 250, 500, 1000, 5000] }
    };
    const SIM_BIG_SHARE = { few: 0.04, normal: 0.12, many: 0.35 };
    function simPlatformList() {
        const sel = (state.settings.simPlatforms || []).filter(k => PLATFORM_KEYS.includes(k));
        return sel.length ? sel : testPlatforms();
    }

    function generateSampleDonation() {
        const platform = pick(simPlatformList());
        const nick = pick(sampleNames);
        const sim = SIM_AMOUNTS[platform];
        const currency = sim ? sim.currency : 'ARS';
        const big = Math.random() < (SIM_BIG_SHARE[state.settings.simBig] || SIM_BIG_SHARE.normal);
        let amount;
        if (big) amount = testBigAmount(platform);
        else if (sim) amount = pick(sim.amounts);
        else {
            // Las "comunes" no llegan al monto del sonido especial (así "Pocas" es de verdad pocas)
            const min = parseFloat(state.settings.bigSoundMin) || 0;
            const normal = min > 0 ? sampleAmounts.filter(a => a < min) : sampleAmounts;
            amount = pick(normal.length ? normal : sampleAmounts);
        }

        // ~35% de las donaciones de prueba traen un link (si está activado)
        let msg = pick(sampleMessages);
        if (state.settings.simLinks !== false && Math.random() < 0.35) msg = pick(linkPhrases)(testLinkFor(platform, true));

        addDonation({ platform, nick, amount, currency, message: msg, isTest: true });
    }

    // --- Ventana de confirmación con el estilo de la app (en vez de la del navegador) ---
    // askConfirm('¿Seguro?', { ok: 'Borrar', cancel: 'Cancelar', danger: true }) → Promise<boolean>
    function askConfirm(message, opts = {}) {
        const tr = (t) => (window.SDi18n ? window.SDi18n.tLines(t) : t);
        // Escape o clic afuera = no hacer nada (si el que llama pide algo distinto de "cancelar", lo dice con opts.escape)
        const onEscape = 'escape' in opts ? opts.escape : false;
        // Ya hay una pregunta abierta (por ej. doble clic): no se abre otra encima
        if (document.querySelector('.sd-confirm-overlay')) return Promise.resolve(onEscape);
        return new Promise(resolve => {
            const prevFocus = document.activeElement;
            const ov = document.createElement('div');
            ov.className = 'sd-confirm-overlay';
            ov.setAttribute('role', 'alertdialog');
            ov.setAttribute('aria-modal', 'true');
            const card = document.createElement('div');
            card.className = 'sd-confirm-card';
            const text = String(message || '');
            const lines = text.split(/\n\s*\n/);
            const title = document.createElement('div');
            title.className = 'sd-confirm-title';
            title.textContent = tr(lines.length > 1 ? lines[0] : text);
            card.appendChild(title);
            if (lines.length > 1) {
                const body = document.createElement('div');
                body.className = 'sd-confirm-body';
                body.textContent = tr(lines.slice(1).join('\n\n'));
                card.appendChild(body);
            }
            const row = document.createElement('div');
            row.className = 'sd-confirm-actions';
            const no = document.createElement('button');
            no.type = 'button'; no.className = 'btn btn-outline'; no.textContent = tr(opts.cancel || 'Cancelar');
            const yes = document.createElement('button');
            const isDanger = !!(opts.danger || /borrar|eliminar|vaciar|restablecer|salir sin|quitar|todo/i.test(text));
            yes.type = 'button'; yes.className = 'btn ' + (isDanger ? 'btn-danger-solid' : 'btn-primary');
            yes.textContent = tr(opts.ok || 'Aceptar');
            row.append(no, yes);
            card.appendChild(row);
            ov.appendChild(card);
            document.body.appendChild(ov);
            const done = (v) => {
                document.removeEventListener('keydown', onKey, true);
                ov.remove();
                try { if (prevFocus && prevFocus.focus) prevFocus.focus(); } catch (e) {}
                resolve(v);
            };
            const onKey = (e) => {
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(onEscape); }
                else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done(document.activeElement !== no); }
            };
            document.addEventListener('keydown', onKey, true);
            no.addEventListener('click', () => done(false));
            yes.addEventListener('click', () => done(true));
            ov.addEventListener('click', (e) => { if (e.target === ov) done(onEscape); });
            // En las preguntas peligrosas el foco queda en el botón seguro: un Enter sin querer no borra nada
            setTimeout(() => (isDanger ? no : yes).focus(), 0);
        });
    }

    // --- Toast Notifications ---
    function showToast(message, type = 'info') {
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.innerHTML = `<i class="fa-solid fa-circle-info"></i> <span>${message}</span>`;
        
        els.toastContainer.appendChild(toast);
        while (els.toastContainer.children.length > 2) els.toastContainer.firstElementChild.remove(); // nunca más de 2 a la vez
        
        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateY(10px)';
            setTimeout(() => toast.remove(), 300);
        }, 3500);
    }

    // --- Conexión Streamlabs (Socket API): Ceneka + YouTube Super Chats ---
    // Ceneka envía sus donaciones a Streamlabs (evento "donation").
    // Si el canal de YouTube está vinculado en Streamlabs, los Super Chats llegan como evento "superchat".
    // Estado general de todas las conexiones (Streamlabs + canales de StreamElements)
    function overallStatus() {
        const all = [];
        if ((state.settings.slToken || '').trim()) all.push(state.streamlabs.status);
        (typeof seConns !== 'undefined' ? seConns : []).forEach(c => all.push(c.status));
        if (!all.length) return 'idle';
        if (all.includes('connected')) return all.every(x => x === 'connected') ? 'connected' : 'partial';
        if (all.includes('connecting')) return 'connecting';
        return 'error';
    }

    // Indicador de conexión del encabezado:
    //  - muestra "✓ <nombre>" por cada conexión activa (si hay varias, van rotando con un fundido)
    //  - las que no están conectadas no se muestran
    //  - si no hay ninguna conectada: "SIN CONEXIÓN"
    var badgeItems = [];
    var badgeIdx = 0;
    var badgeTimer = null;

    function connectionDetails() {
        const rows = [];
        (typeof seConns !== 'undefined' ? seConns : []).forEach(c => rows.push({ label: c.label, status: c.status, text: c.text }));
        if ((state.settings.slToken || '').trim()) {
            const st = state.streamlabs.status;
            rows.push({ label: 'Streamlabs', status: st, text: st === 'connected' ? 'Conectado' : (st === 'connecting' ? 'Conectando…' : 'Sin conexión') });
        }
        return rows;
    }

    function setBadgeItems(items) {
        const badge = document.getElementById('live-badge');
        if (!badge) return;
        const span = badge.querySelector('span');
        if (items.join('|') === badgeItems.join('|')) return;
        badgeItems = items;
        badgeIdx = 0;
        if (span) span.textContent = items[0] || '';
        clearInterval(badgeTimer);
        badgeTimer = null;
        if (items.length > 1) {
            badgeTimer = setInterval(() => {
                badge.classList.add('fading');
                setTimeout(() => {
                    badgeIdx = (badgeIdx + 1) % badgeItems.length;
                    if (span) span.textContent = badgeItems[badgeIdx];
                    badge.classList.remove('fading');
                }, 350);
            }, 3000);
        }
    }

    function updateLiveBadge() {
        const badge = document.getElementById('live-badge');
        if (!badge) return;
        const rows = connectionDetails();
        const connected = rows.filter(r => r.status === 'connected');
        let cls, items;
        if (connected.length) {
            cls = 'live';
            items = connected.map(r => '✓ ' + r.label);
        } else if (state.isSimulating) {
            cls = 'connecting';
            items = ['SIMULACIÓN'];
        } else {
            cls = rows.some(r => r.status === 'connecting') ? 'connecting' : (rows.length ? 'error' : 'idle');
            items = ['SIN CONEXIÓN'];
        }
        badge.className = 'badge-live ' + cls + (badge.classList.contains('fading') ? ' fading' : '');
        try { updateConnAttention(); } catch (e) {}
        badge.title = rows.length
            ? rows.map(r => `${r.label}: ${r.text}`).join('\n') + (state.isSimulating ? '\nSimulador encendido' : '')
            : 'No hay conexiones configuradas (Opciones → Conexión)';
        setBadgeItems(items);
    }

    function setStreamlabsStatus(status, text) {
        state.streamlabs.status = status;
        updateLiveBadge();
        refreshPlatformVisibility();
        ['sl-status-header', 'sl-status-settings'].forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            el.className = 'sl-status ' + status;
            const label = el.querySelector('span');
            if (label) label.textContent = text;
        });
    }

    function parseNumber(value) {
        // Monto de una donación: solo números finitos y positivos (un negativo, "Infinity" o 400 dígitos no son un monto)
        const ok = n => (Number.isFinite(n) && n > 0 && n < 1e15) ? n : 0; // (los Super Chats vienen en millonésimas: hasta 1e15)
        if (typeof value === 'number') return ok(value);
        if (!value) return 0;
        if (/^\s*\+?\d*\.?\d+e[+-]?\d+\s*$/i.test(String(value))) return ok(Number(String(value).trim())); // 1e3 = 1000 (no 13)
        let str = String(value).replace(/[^\d.,-]/g, '');
        // "1.500,50" (formato AR) -> 1500.50 ; "1,500.50" -> 1500.50 ; "500" -> 500
        if (str.includes(',') && str.includes('.')) {
            str = str.lastIndexOf(',') > str.lastIndexOf('.')
                ? str.replace(/\./g, '').replace(',', '.')
                : str.replace(/,/g, '');
        } else if (str.includes(',')) {
            str = /,\d{1,2}$/.test(str) ? str.replace(',', '.') : str.replace(/,/g, '');
        }
        return ok(parseFloat(str) || 0);
    }

    // Evita mostrar dos veces la misma donación si llega por Streamlabs Y por StreamElements.
    // Solo cuenta como repetida si la anterior igual vino del OTRO servicio: dos donaciones iguales por el mismo
    // servicio (dos "Anónimo" de $1000 seguidos) son dos personas, y las repetidas del mismo servicio ya se filtran por id.
    var recentRealDonations = [];
    function isCrossServiceDuplicate(platform, nick, amount, src) {
        const now = Date.now();
        recentRealDonations = recentRealDonations.filter(r => now - r.t < 30000);
        const key = platform + '|' + String(nick || '').toLowerCase().trim() + '|' + Math.round((parseFloat(amount) || 0) * 100);
        const i = recentRealDonations.findIndex(r => r.key === key && r.src !== src);
        if (i >= 0) { recentRealDonations.splice(i, 1); return true; }
        recentRealDonations.push({ key, src, t: now });
        return false;
    }

    function rememberSLPlatform(p) {
        const list = state.settings.slPlatforms || [];
        if (list.includes(p)) return;
        state.settings.slPlatforms = list.concat(p);
        persistSettings();
        refreshPlatformVisibility();
    }

    function handleStreamlabsEvent(eventData) {
        if (!eventData || !eventData.type) return;
        const items = Array.isArray(eventData.message) ? eventData.message : [eventData.message];

        items.forEach(m => {
            if (!m) return;
            const uid = m._id || m.id || (eventData.event_id ? eventData.event_id + '_' + (m.name || '') : null);
            const sid = uid ? 'sl_' + String(uid).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80) : undefined;
            if (uid) {
                if (state.streamlabs.processedIds.has(uid)) return; // evita duplicados
                state.streamlabs.processedIds.add(uid);
            }

            if (eventData.type === 'donation') {
                // Donaciones de Ceneka (y cualquier otra donación que reciba Streamlabs)
                const amount = parseNumber(m.amount);
                if (!amount) return;
                if (isCrossServiceDuplicate('ceneka', m.from || m.name, amount, 'sl')) return;
                addDonation({
                    id: sid,
                    platform: 'ceneka',
                    nick: m.from || m.name || 'Anónimo',
                    amount: amount,
                    currency: m.currency || 'ARS',
                    formattedAmount: m.formatted_amount || m.formattedAmount || `$${amount.toLocaleString('es-AR')}`,
                    message: m.message || '',
                    timestamp: Date.now()
                });
            } else if (eventData.type === 'bits') {
                rememberSLPlatform('twitch');
                // Bits de Twitch (si Twitch está vinculado en Streamlabs)
                const amount = parseNumber(m.amount);
                if (!amount) return;
                if (isCrossServiceDuplicate('twitch', m.name || m.display_name, amount, 'sl')) return;
                addDonation({
                    id: sid,
                    platform: 'twitch',
                    nick: m.name || m.display_name || 'Usuario de Twitch',
                    amount: amount,
                    currency: 'BITS',
                    message: m.message || '',
                    timestamp: Date.now()
                });
            } else if (eventData.type === 'superchat') {
                rememberSLPlatform('youtube');
                // Super Chats de YouTube: el monto viene en "micros" (5000000 = 5)
                const raw = parseNumber(m.amount);
                const amount = raw >= 10000 ? raw / 1000000 : raw;
                if (!amount) return;
                if (isCrossServiceDuplicate('youtube', m.name, amount, 'sl')) return;
                addDonation({
                    id: sid,
                    platform: 'youtube',
                    nick: m.name || 'Usuario de YouTube',
                    amount: amount,
                    currency: m.currency || 'ARS',
                    formattedAmount: m.displayString || `${m.currency || '$'} ${amount.toLocaleString('es-AR')}`,
                    message: m.comment || m.message || '',
                    timestamp: Date.now()
                });
            }
        });
    }

    function disconnectStreamlabs() {
        if (state.streamlabs.socket) {
            try { state.streamlabs.socket.off(); state.streamlabs.socket.disconnect(); } catch (e) {}
            state.streamlabs.socket = null;
        }
        if (state.streamlabs.native) {
            state.streamlabs.native.closed = true;
            clearInterval(state.streamlabs.native.ping);
            clearTimeout(state.streamlabs.native.retryTimer);
            try { state.streamlabs.native.ws.close(); } catch (e) {}
            state.streamlabs.native = null;
        }
    }

    // Conexión a Streamlabs sin librería (protocolo Socket.IO v2 / Engine.IO v3 sobre WebSocket)
    function connectStreamlabsNative(token) {
        const n = { closed: false, ws: null, ping: null, retry: 0, retryTimer: null };
        state.streamlabs.native = n;
        const open = () => {
            if (n.closed) return;
            setStreamlabsStatus('connecting', n.retry ? 'Reconectando…' : 'Conectando…');
            let ws;
            try {
                ws = new WebSocket(`wss://sockets.streamlabs.com/socket.io/?token=${encodeURIComponent(token)}&EIO=3&transport=websocket`);
            } catch (e) {
                setStreamlabsStatus('error', 'Error de conexión');
                return;
            }
            n.ws = ws;
            ws.onmessage = (ev) => {
                const data = String(ev.data || '');
                if (data[0] === '0') {
                    // Apertura: cada cuánto mandar "ping"
                    let interval = 25000;
                    try { interval = JSON.parse(data.slice(1)).pingInterval || interval; } catch (e) {}
                    clearInterval(n.ping);
                    n.ping = setInterval(() => { try { ws.send('2'); } catch (e) {} }, interval);
                } else if (data.startsWith('40')) {
                    const first = n.retry === 0;
                    n.retry = 0;
                    setStreamlabsStatus('connected', 'Streamlabs conectado');
                    if (first) showToast('✅ Conectado a Streamlabs', 'success');
                } else if (data.startsWith('41')) {
                    try { ws.close(); } catch (e) {} // cortó el servidor: al cerrar se reintenta
                } else if (data.startsWith('44')) {
                    n.authError = true;
                    setStreamlabsStatus('error', 'Token inválido o error');
                    try { ws.close(); } catch (e) {}
                } else if (data.startsWith('42')) {
                    try {
                        const arr = JSON.parse(data.slice(2));
                        if (arr[0] === 'event') handleStreamlabsEvent(arr[1]);
                    } catch (e) {}
                }
            };
            ws.onerror = () => {};
            ws.onclose = () => {
                clearInterval(n.ping);
                if (n.closed || n.authError) return;
                n.retry++;
                setStreamlabsStatus('connecting', 'Reconectando…');
                n.retryTimer = setTimeout(open, Math.min(30000, 2000 * n.retry));
            };
        };
        open();
    }

    let slDrops = 0;
    function connectStreamlabs() {
        disconnectStreamlabs();
        const token = (state.settings.slToken || '').trim();
        if (!token) {
            setStreamlabsStatus('idle', 'Sin configurar');
            return;
        }
        if (typeof io === 'undefined') {
            // Sin el archivo socket.io.js: conexión directa (no hace falta ningún archivo extra)
            connectStreamlabsNative(token);
            return;
        }

        setStreamlabsStatus('connecting', 'Conectando…');
        const socket = io(`https://sockets.streamlabs.com?token=${encodeURIComponent(token)}`, {
            transports: ['websocket'],
            forceNew: true,
            reconnection: true,
            reconnectionDelay: 2000,
            reconnectionDelayMax: 15000
        });
        state.streamlabs.socket = socket;

        socket.on('connect', () => {
            setStreamlabsStatus('connected', 'Streamlabs conectado');
            showToast('✅ Conectado a Streamlabs', 'success');
        });
        socket.on('disconnect', (reason) => {
            setStreamlabsStatus('connecting', 'Reconectando…');
            // Si corta el servidor, la librería no reintenta sola: se arma una conexión nueva
            if (reason === 'io server disconnect') {
                slDrops++;
                setTimeout(() => { if (state.streamlabs.socket === socket) connectStreamlabs(); }, Math.min(60000, 5000 * slDrops));
            }
        });
        socket.on('connect_error', () => setStreamlabsStatus('error', 'Error de conexión'));
        socket.on('error', (err) => {
            console.warn('Streamlabs error:', err);
            setStreamlabsStatus('error', 'Token inválido o error');
        });
        socket.on('event', handleStreamlabsEvent);
    }

    connectStreamlabs();

    // ==========================================================================
    // STREAMELEMENTS (Astro WebSocket) — un token (JWT) por canal
    // ==========================================================================
    var seConns = [];
    var seProcessedIds = new Set();

    function setSEStatus(c, status, text) {
        c.status = status;
        c.text = text;
        const el = document.getElementById('se-status-' + c.index);
        if (el && el.dataset.token === c.token) {
            el.className = 'sl-status ' + status;
            const label = el.querySelector('span');
            if (label) label.textContent = text;
        }
        updateLiveBadge();
        refreshPlatformVisibility();
    }

    // Guarda la plataforma detectada de un canal (para mostrar solo las conectadas)
    function setDetectedPlatform(c, provider) {
        const p = String(provider || '').toLowerCase();
        if (!c || !PLATFORMS[p] || p === 'ceneka') return;
        const ch = (state.settings.seChannels || [])[c.index];
        if (!ch || String(ch.token || '').trim() !== c.token || ch.detected === p) return;
        ch.detected = p;
        persistSettings();
        refreshPlatformVisibility();
    }

    // Pregunta a StreamElements de qué plataforma es el canal (YouTube, Twitch o Kick)
    function detectSEProvider(c) {
        if (!c || (c.providerAsked && c.channelId)) return Promise.resolve(c && c.channelId);
        if (c.providerPending) return c.providerPending;
        c.providerAsked = true;
        c.providerPending = fetch('https://api.streamelements.com/kappa/v2/channels/me', { headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/json' } })
            .then(r => r.ok ? r.json() : null)
            .then(j => {
                if (j && j.provider) setDetectedPlatform(c, j.provider);
                if (j && j._id) c.channelId = String(j._id).replace(/[^A-Za-z0-9]/g, '');
                return c.channelId;
            })
            .catch(() => null)
            .then(v => { c.providerPending = null; return v; });
        return c.providerPending;
    }

    // --- Donaciones que llegaron con la app cerrada ---
    // Se guarda cuándo se vio cada canal por última vez; al reconectar se le pide a StreamElements
    // la actividad de ese período (hasta 7 días). La primera vez que se conecta un canal no se trae nada viejo.
    function seSeenKey(c) { return String(c.token).slice(-16); }
    // "seLastSeen" = hasta dónde se le preguntó a StreamElements CON ÉXITO. Solo avanza cuando contesta bien,
    // así un corte de internet, la PC suspendida o un error del servidor no hacen perder ese rato.
    const SE_SWEEP_MS = 5 * 60000, SE_RETRY_MS = 60000, SE_OVERLAP_MS = 10 * 60000, SE_PAGE = 100;
    // Donaciones ya procesadas (se guardan: una que borraste no vuelve a entrar)
    function seDoneList() { return Array.isArray(state.settings.seDoneIds) ? state.settings.seDoneIds : (state.settings.seDoneIds = []); }
    function seRememberId(id) {
        const list = seDoneList();
        if (!id || list.includes(id)) return;
        list.push(id);
        if (list.length > 800) list.splice(0, list.length - 800);
        persistSettings();
    }
    // Recién actualizada desde una versión sin esa lista: la primera vez se mira solo 2 minutos atrás,
    // para no traer de vuelta algo que ya habías borrado
    const seUpgraded = !Array.isArray(state.settings.seDoneIds);
    let seTick = Date.now();
    setInterval(() => {
        const now = Date.now(), slept = now - seTick > 150000; // la PC estuvo suspendida
        seTick = now;
        if (slept) seRestartAll();
        seConns.forEach(c => { if (now - (c.sweptAt || 0) >= (c.sweepFailed ? SE_RETRY_MS : SE_SWEEP_MS) && c.sweptAt) recoverSEActivities(c); });
    }, 30000);
    function seRestartAll() { seConns.forEach(c => { if (c.restart) c.restart(); }); }
    window.addEventListener('online', seRestartAll); // volvió internet: conexión nueva y se pide lo que faltó

    // Trae todo lo de un período. Si llega una página llena, parte el período en dos (no depende del orden en que venga).
    async function seFetchActivities(c, channelId, after, before) {
        const found = new Map(), windows = [[after, before]];
        let calls = 0;
        while (windows.length) {
            if (++calls > 60) throw new Error('demasiadas');
            const [from, to] = windows.pop();
            const q = new URLSearchParams({ after: new Date(from).toISOString(), before: new Date(to).toISOString(), limit: String(SE_PAGE), origin: 'feed' });
            ['tip', 'superchat', 'cheer', 'kicks'].forEach(t => q.append('types', t));
            const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
            let list;
            try {
                const r = await fetch(`https://api.streamelements.com/kappa/v2/activities/${channelId}?${q}`, { headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/json' }, signal: ctl.signal });
                if (!r.ok) throw new Error(String(r.status));
                list = await r.json();
            } finally { clearTimeout(timer); }
            if (!Array.isArray(list)) throw new Error('respuesta');
            list.forEach(a => { if (a) found.set(a._id || a.activityId || JSON.stringify(a), a); });
            if (list.length >= SE_PAGE && to - from > 2000) {
                const mid = Math.floor((from + to) / 2);
                windows.push([from, mid], [mid, to]);
            }
        }
        return Array.from(found.values());
    }

    const seDonationId = (id) => 'se_' + String(id).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80);
    function addRecovered(c, list, after) {
        const listed = new Set(list.map(a => seDonationId(a._id || a.activityId)));
        let n = 0;
        list.slice().sort((x, y) => new Date(x.createdAt) - new Date(y.createdAt)).forEach(a => {
            const ts = Date.parse(a.createdAt || a.updatedAt || '');
            if (!ts || ts < after) return;
            const id = a._id || a.activityId;
            if (id && !seDoneList().includes(seDonationId(id)) && !state.donations.some(x => x.id === seDonationId(id))) {
                // La misma donación con otro identificador (llegó en vivo o por Streamlabs): no se duplica
                const d = a.data || {};
                const clean = safeDonation({ nick: d.displayName || d.username || d.name, amount: parseNumber(d.amount), message: d.message || '' });
                // Cada donación ya cargada puede "tapar" a una sola (queda anotado): si alguien manda dos iguales, entran las dos
                const same = state.donations.find(x => !x.isTest && !listed.has(x.id) && !seDoneList().includes('=' + x.id) && Math.abs(x.timestamp - ts) < 120000
                    && x.amount === clean.amount && nickKey(x.nick) === nickKey(clean.nick) && (x.message || '') === clean.message);
                if (same) { seRememberId('=' + same.id); seRememberId(seDonationId(id)); return; }
            }
            if (handleSEActivity(a, null, c, { recovered: true, timestamp: ts })) n++;
        });
        return n;
    }

    function recoverSEActivities(c) {
        if (!c || c.closed || c.authError) return;
        if (c.recovering) { c.again = true; return; }
        const map = state.settings.seLastSeen || (state.settings.seLastSeen = {});
        const last = map[seSeenKey(c)], now = Date.now();
        const overlap = seUpgraded && !c.sweptAt ? 2 * 60000 : SE_OVERLAP_MS;
        seDoneList();
        c.sweptAt = now;
        if (!last || state.settings.recoverMissed === false) { // canal nuevo (o recuperación apagada): arranca desde ahora
            map[seSeenKey(c)] = now;
            persistSettings();
            return;
        }
        const after = Math.max(last - overlap, now - 7 * 24 * 3600000);
        c.recovering = true;
        detectSEProvider(c).then(channelId => {
            if (!channelId) throw new Error('canal');
            return seFetchActivities(c, channelId, after, now);
        }).then(list => {
            if (c.closed) return;
            const n = addRecovered(c, list, after);
            c.sweepFailed = false;
            map[seSeenKey(c)] = now;
            persistSettings();
            if (n) showToast(`📥 Se recuperaron ${n} donaci${n === 1 ? 'ón' : 'ones'} que no habían llegado (${escapeHTML(c.label)})`, 'info');
        }).catch(() => { c.sweepFailed = true; }).then(() => {
            c.recovering = false;
            if (c.again) { c.again = false; if (!c.sweepFailed) recoverSEActivities(c); }
        });
    }

    function handleSEActivity(a, msgId, conn, opts) {
        if (!a || !a.type) return;
        opts = opts || {};
        if (conn) {
            const byType = { superchat: 'youtube', cheer: 'twitch', kicks: 'kick' }[a.type];
            if (byType) setDetectedPlatform(conn, byType);
            if (a.provider) setDetectedPlatform(conn, a.provider);
        }
        const id = a._id || a.activityId || msgId;
        const donationId = id ? 'se_' + String(id).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80) : undefined;
        if (id) {
            if (seProcessedIds.has(id) || seDoneList().includes(donationId)) return;
            seProcessedIds.add(id);
        }
        // Ya está en el historial (por ejemplo, recuperada antes)
        if (donationId && state.donations.some(x => x.id === donationId)) return;
        const d = a.data || {};
        const nick = d.displayName || d.username || d.name || 'Anónimo';
        const message = d.message || '';
        const amount = parseNumber(d.amount);
        let item = null;

        switch (a.type) {
            case 'tip':       // Donaciones (Ceneka manda las suyas como "tip")
                item = { platform: 'ceneka', nick, amount, currency: d.currency || 'ARS', message };
                break;
            case 'superchat': // Super Chats de YouTube
                item = { platform: 'youtube', nick, amount, currency: d.currency || 'USD', message };
                break;
            case 'cheer':     // Bits de Twitch
                item = { platform: 'twitch', nick, amount, currency: 'BITS', message };
                break;
            case 'kicks':     // KICKs de Kick
                item = { platform: 'kick', nick, amount, currency: 'KICKS', message };
                break;
            default:
                return; // seguidores, subs, etc.: no se muestran
        }
        if (!item.amount) return;
        if (donationId) seRememberId(donationId);
        if (!opts.recovered && isCrossServiceDuplicate(item.platform, item.nick, item.amount, 'se')) return;
        addDonation({ ...item, id: donationId, timestamp: opts.timestamp || Date.now(), recovered: !!opts.recovered });
        if (a.type === 'tip' && conn && donationId) cenekaMailLookup(donationId, a, conn);
        return true;
    }

    // ---- Ceneka: reconocer a quien dona por su mail (sin guardar el mail) ----
    // StreamElements no manda el mail en el aviso en vivo, pero sí en el detalle de la donación.
    // De ese mail se guarda solo una huella (SHA-256): sirve para reconocerlo, no para leerlo.
    async function mailHash(email) {
        const e = String(email || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || !(window.crypto && crypto.subtle)) return '';
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('streamdonations:' + e));
        return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    async function cenekaMailLookup(donationId, a, conn) {
        try {
            const tipId = a.data && a.data.tipId, ch = a.channel;
            if (!conn.token || !/^[0-9a-f]{24}$/i.test(tipId || '') || !/^[0-9a-f]{24}$/i.test(ch || '')) return;
            const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
            const res = await fetch(`https://api.streamelements.com/kappa/v2/tips/${ch}/${tipId}`, { headers: { Authorization: 'Bearer ' + conn.token, Accept: 'application/json' }, signal: ctl.signal });
            clearTimeout(t);
            if (!res.ok) return;
            const j = await res.json();
            const h = await mailHash(j && j.donation && j.donation.user && j.donation.user.email);
            if (!h) return;
            const d = state.donations.find(x => x.id === donationId);
            if (!d) return;
            const was = isFeatured(d);
            d.mailH = h;
            saveDonationsToStorage();
            // Si por el mail resulta destacada, se manda solo a la fuente Destacadas (en la de siempre ya está)
            if (!was && isFeatured(d) && !d.isRead && !d.holdUntil) obsWsSend({ type: 'NEW_DONATION', data: Object.assign(overlayPayload(d), { featOnly: true }) });
        } catch (e) {}
    }

    function openSE(channel, index) {
        const c = {
            label: channel.label || `Canal ${index + 1}`,
            token: String(channel.token || '').trim(),
            index, status: 'connecting', text: 'Conectando…',
            retry: 0, closed: false, authError: false, ws: null, timer: null
        };

        const connect = () => {
            if (c.closed) return;
            setSEStatus(c, 'connecting', c.retry ? 'Reconectando…' : 'Conectando…');
            let ws;
            try {
                ws = new WebSocket('wss://astro.streamelements.com');
            } catch (e) {
                setSEStatus(c, 'error', 'Error de conexión');
                return;
            }
            c.ws = ws;
            ws.onopen = () => {
                ws.send(JSON.stringify({
                    type: 'subscribe',
                    nonce: 'activities-' + index + '-' + Date.now(),
                    data: { topic: 'channel.activities', token: c.token, token_type: 'jwt' }
                }));
            };
            ws.onmessage = (ev) => {
                let msg;
                try { msg = JSON.parse(ev.data); } catch (e) { return; }
                if (msg.type === 'response') {
                    if (msg.error) {
                        // Errores internos o por demasiados pedidos son pasajeros: se reintenta
                        c.authError = ['err_unauthorized', 'err_bad_request', 'invalid_message'].includes(msg.error);
                        const why = msg.error === 'err_unauthorized' ? 'Token inválido'
                            : (msg.data && msg.data.message ? msg.data.message : msg.error);
                        setSEStatus(c, 'error', why);
                        try { ws.close(); } catch (e) {}
                    } else {
                        const first = c.retry === 0 && c.status !== 'connected';
                        c.retry = 0;
                        setSEStatus(c, 'connected', 'Conectado');
                        detectSEProvider(c).then(() => recoverSEActivities(c));
                        if (first) showToast(`✅ StreamElements conectado (${escapeHTML(c.label)})`, 'success');
                    }
                } else if (msg.type === 'message' && msg.topic === 'channel.activities') {
                    handleSEActivity(msg.data, msg.id, c);
                } else if (msg.type === 'reconnect') {
                    try { ws.close(); } catch (e) {}
                }
            };
            ws.onerror = () => {};
            ws.onclose = () => {
                if (c.closed || c.authError) return; // con token inválido no reintenta
                c.retry++;
                setSEStatus(c, 'connecting', 'Reconectando…');
                c.timer = setTimeout(connect, Math.min(30000, 2000 * c.retry));
            };
        };

        // Conexión nueva (al volver internet o la PC de suspensión, la vieja puede haber quedado muerta sin avisar)
        c.restart = () => {
            if (c.closed || c.authError) return;
            clearTimeout(c.timer);
            const old = c.ws;
            if (old) { old.onopen = old.onmessage = old.onclose = null; try { old.close(); } catch (e) {} }
            c.retry = 1;
            connect();
        };
        connect();
        return c;
    }

    function disconnectAllSE() {
        seConns.forEach(c => {
            c.closed = true;
            clearTimeout(c.timer);
            try { if (c.ws) c.ws.close(); } catch (e) {}
        });
        seConns = [];
    }

    function connectAllSE() {
        disconnectAllSE();
        (state.settings.seChannels || []).forEach((ch, i) => {
            if (String(ch.token || '').trim()) seConns.push(openSE(ch, i));
        });
        updateLiveBadge();
    }

    connectAllSE();

    // Cotizaciones: al abrir y cada media hora (si hay cambios se recalculan totales, meta y destacadas)
    applyCurSymbols();
    ['cfg-fx-country', 'cfg-fx-mode'].forEach(id => { const el = $(id); if (el) el.addEventListener('change', fxRows); });
    { const b = $('btn-fx-refresh'); if (b) b.addEventListener('click', () => refreshFx(true).then(() => showToast(ratePerUsd() > 0 ? 'Cotización actualizada' : 'No se pudo conseguir la cotización', ratePerUsd() > 0 ? 'success' : 'warning'))); }
    setTimeout(() => refreshFx(false), 1500);
    setInterval(() => refreshFx(false), 30 * 60000);

    // --- MODO OBS (Overlay Popup Engine & OBS Studio Source) ---
    // Mientras tenés abierto un menú o "Ver en grande", la lista no se mueve: las nuevas esperan y entran al cerrar
    let freezeQ = [], freezeT = null;
    function setUiFreeze(on) {
        state.uiFreeze = !!on;
        clearTimeout(freezeT);
        if (on) { freezeT = setTimeout(() => setUiFreeze(false), 120000); return; } // por las dudas: nunca más de 2 minutos
        const q = freezeQ; freezeQ = [];
        q.forEach(id => { const d = state.donations.find(x => x.id === id); if (d && !d.isRead && !d.blocked) pushToOverlay(d); });
    }
    function uiBusy() { return !$('user-menu').classList.contains('hidden') || !els.modalFocus.classList.contains('hidden'); }
    function pushToOverlay(donation) {
        if (!donation || donation.holdUntil) return; // en espera: sale cuando venza el retraso
        if (state.uiFreeze) { if (!freezeQ.includes(donation.id)) freezeQ.push(donation.id); return; }
        // Si hay un monto mínimo configurado y la donación es menor, no se envía a OBS
        // (las destacadas igual van a la fuente "Destacadas", aunque no lleguen al mínimo)
        const below = belowMin(donation, state.settings.obsMinAmount);
        if (below && !isFeatured(donation)) {
            return;
        }

        const payload = overlayPayload(donation);
        if (below) payload.featOnly = true;

        const msg = { type: 'NEW_DONATION', data: payload };

        // 1. BroadcastChannel (funciona entre pestañas del mismo origen, ej: localhost)
        if (state.obsChannel) {
            try { state.obsChannel.postMessage(msg); } catch (e) {}
        }

        // 2. localStorage COLA — acumula donaciones para que obs.html las lea sin perder ninguna
        try {
            const queue = JSON.parse(localStorage.getItem('obs_donation_queue') || '[]');
            queue.push({ ...payload, _t: Date.now() });
            localStorage.setItem('obs_donation_queue', JSON.stringify(queue));
        } catch (e) {}

        // 3. Ventana directa via postMessage (funciona siempre, incluso con file://)
        overlayPost(msg);
        // 4. Fuente de navegador de OBS (modo transparente real)
        obsWsSend(msg);
    }

    // ---- Donaciones en espera (retraso antes de OBS) ----
    const holdTimers = new Map();
    function releaseHold(id) {
        clearTimeout(holdTimers.get(id)); holdTimers.delete(id);
        const d = state.donations.find(x => x.id === id);
        if (!d || !d.holdUntil) return;
        delete d.holdUntil;
        if (d.isRead || d.blocked) { render(); return; } // la descartaste: no sale
        if (d.quietHold) delete d.quietHold; // recuperada: sin sonido ni voz
        else { playDonationSound(d.tier, d); speakDonation(d); }
        saveDonationsToStorage();
        pushToOverlay(d);
        render();
        // La tenías abierta mientras esperaba: con "Replicar en OBS" entra ya destacada
        if (state.activeFocusId === id && mirrorActive()) setTimeout(() => { if (state.activeFocusId === id) mirrorFocus(id); }, 700);
    }
    window.releaseHoldNow = releaseHold;
    function holdDonation(d, secs) {
        d.holdUntil = Date.now() + secs * 1000;
        clearTimeout(holdTimers.get(d.id));
        holdTimers.set(d.id, setTimeout(() => releaseHold(d.id), secs * 1000));
        saveDonationsToStorage();
    }
    // Se cerró la app con donaciones en espera: vuelven a esperar, para que puedas revisarlas
    state.donations.filter(d => d.holdUntil).forEach(d => {
        if (d.isRead || d.blocked || !state.settings.obsDelayOn) { delete d.holdUntil; return; }
        d.quietHold = true;
        holdDonation(d, Math.min(60, Math.max(1, parseInt(state.settings.obsDelay, 10) || 5)));
    });

    function dismissOverlayAlert(id) {
        const msg = { type: 'DISMISS_ALERT', id: id };
        obsWsSend(msg);

        if (state.obsChannel) {
            try { state.obsChannel.postMessage(msg); } catch (e) {}
        }

        // Cola de dismiss para que obs.html las lea sin perder ninguna
        try {
            const queue = JSON.parse(localStorage.getItem('obs_dismiss_queue') || '[]');
            queue.push({ id: id, _t: Date.now() });
            localStorage.setItem('obs_dismiss_queue', JSON.stringify(queue));
        } catch (e) {}

        overlayPost(msg);
    }

    function syncUnreadToOverlay() {
        const unread = state.donations.filter(d => !d.isRead && !d.holdUntil && !belowMin(d, state.settings.obsMinAmount));

        // La ventana de OBS recién abierta arranca limpia: la cola se rearma solo con las pendientes
        // (así no aparecen donaciones que ya leíste mientras la ventana estaba cerrada)
        try {
            localStorage.setItem('obs_dismiss_queue', '[]');
            localStorage.setItem('obs_donation_queue', '[]');
        } catch (e) {}
        if (unread.length === 0) return;

        // Escribir en la cola para que obs.html las cargue inmediatamente
        try {
            const queue = [];
            const existingIds = new Set();

            // Orden cronológico inverso (las más antiguas primero, para que al hacer prepend queden en orden)
            [...unread].reverse().forEach(donation => {
                if (!existingIds.has(donation.id)) {
                    queue.push({ ...overlayPayload(donation), _t: Date.now() });
                }
            });
            localStorage.setItem('obs_donation_queue', JSON.stringify(queue));
        } catch (e) {}

        // Si la ventana ya está abierta, enviar también por postMessage
        if (overlayAny()) [...unread].reverse().forEach(donation => overlayPost({ type: 'NEW_DONATION', data: overlayPayload(donation) }));
    }

    // El botón "Modo OBS" solo se ve si lo prendiste (Opciones → Diseño → OBS, modo experto) o si la ventana está abierta
    function paintObsWinBtn() {
        const open = !!(state.overlayWindow && !state.overlayWindow.closed);
        els.btnOpenOverlay.classList.toggle('hidden', !(state.settings.obsWinBtn === true || open));
    }
    paintObsWinBtn(); setInterval(paintObsWinBtn, 2000);
    els.btnOpenOverlay.addEventListener('click', () => {
        // Si ya está abierta, se trae al frente (no se abre otra)
        if (state.overlayWindow && !state.overlayWindow.closed) { try { state.overlayWindow.focus(); } catch (e) {} return; }
        syncUnreadToOverlay();
        state.overlayWindow = window.open('obs.html', 'StreamDonations_Overlay', 'width=560,height=760,menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes');
        if (!state.overlayWindow) {
            showToast('Ventana bloqueada. Por favor permite las ventanas emergentes o agrega obs.html a OBS Studio', 'info');
        } else {
            showToast('Ventana de Modo OBS abierta (obs.html)', 'success');
        }
    });

    // Polling: leer la cola de "marcar como leído" desde OBS (funciona en file://)
    setInterval(() => {
        try {
            const raw = localStorage.getItem('obs_mark_read_queue');
            if (raw) {
                const queue = JSON.parse(raw);
                if (Array.isArray(queue) && queue.length > 0) {
                    queue.forEach(data => {
                        if (data && data.id) {
                            if (data.id === 'all') {
                                // Marcar TODAS como leídas
                                state.donations.forEach(d => { d.isRead = true; });
                                saveDonationsToStorage();
                                render();
                                showToast('Todas las donaciones marcadas como leídas desde OBS', 'info');
                            } else {
                                const item = state.donations.find(d => d.id === data.id);
                                if (item && !item.isRead) {
                                    item.isRead = true;
                                    saveDonationsToStorage();
                                    render();
                                    dismissOverlayAlert(item.id);
                                }
                            }
                        }
                    });
                    localStorage.setItem('obs_mark_read_queue', '[]');
                }
            }
        } catch(err) {}
    }, 600);

    // --- Event Listeners & Controls ---
    els.inputSearch.addEventListener('input', (e) => {
        state.filter.search = e.target.value;
        render();
    });

    els.selectSort.value = state.filter.sort;
    els.selectSort.addEventListener('change', (e) => {
        state.filter.sort = e.target.value;
        render();
        mirrorToObs();
    });

    els.selectPlatform.addEventListener('change', (e) => {
        state.filter.platform = e.target.value;
        render();
        mirrorToObs();
    });

    // "Replicar en OBS": la plataforma y el orden del panel se ven igual en OBS (ventana Modo OBS y fuente por link)
    function mirrorToObs(force) {
        if (!mirrorActive() && !force) return;
        const key = state.filter.platform || 'all';
        // Vista dividida sin una plataforma elegida: OBS muestra solo las de las columnas elegidas
        const cols = state.layout === 'split' && key === 'all' ? visiblePlatforms().filter(k => (state.settings.splitColumns || []).includes(k)) : [];
        shareObsFilter({ key, sort: state.filter.sort, min: state.filter.minAmount || 0, keys: cols.length ? cols : null }, 'panel');
    }
    // Lo que hacés en la app siempre se ve igual en OBS (menos bloquear, favoritos y los menús, que son solo para vos)
    // Tu lista personal (Leídas, Guardados o una búsqueda): la ves solo vos y OBS no cambia
    function personalView() { return !!(state.showOnlyRead || state.showOnlySaved || (state.filter.search || '').trim()); }
    function mirrorActive() { return !personalView(); }
    function paintSyncPause() {
        const bar = $('sync-paused-bar'); if (!bar) return;
        const pv = personalView();
        bar.classList.toggle('hidden', !pv);
        { const t = $('col-unified-title'); if (t) t.textContent = state.showOnlySaved ? 'Guardadas' : state.showOnlyRead ? 'Leídas' : (state.filter.search || '').trim() ? 'Resultados de la búsqueda' : 'Todas las donaciones'; }
        if (pv) {
            const what = state.showOnlySaved ? 'tus guardadas' : state.showOnlyRead ? 'las leídas' : 'la búsqueda';
            bar.querySelector('span').innerHTML = `<strong>${what === 'la búsqueda' ? 'Estás buscando' : 'Estás viendo ' + what}</strong>: esta lista la ves solo vos, OBS no cambia. Si tildás o eliminás una, igual se va del directo.`;
            const r = $('btn-sync-resume'); if (r) r.innerHTML = '<i class="fa-solid fa-video"></i> Volver a la vista';
        }
    }
    function leavePersonalView() {
        if (state.showOnlySaved) setSavedView(false);
        if (state.showOnlyRead) {
            state.showOnlyRead = false;
            els.btnToggleReadView.classList.remove('active-archive');
            if (els.readViewIcon) els.readViewIcon.className = 'fa-solid fa-box-archive';
            if (els.readViewText) els.readViewText.textContent = 'Leídas';
        }
        if (state.filter.search) { state.filter.search = ''; els.inputSearch.value = ''; }
        render();
    }
    { const r = $('btn-sync-resume'); if (r) r.addEventListener('click', leavePersonalView); }
    setTimeout(() => mirrorToObs(), 0);

    let mirrorMinT = null;
    els.inputMinAmount.addEventListener('input', (e) => {
        state.filter.minAmount = parseFloat(e.target.value) || 0;
        render();
        clearTimeout(mirrorMinT); mirrorMinT = setTimeout(() => mirrorToObs(), 350);
    });

    // --- Filtro de período (selector compacto + panel "Personalizado") ---
    const periodSelect = document.getElementById('select-period');
    const periodPopover = document.getElementById('period-popover');

    function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }

    function fmtShort(d) {
        return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) + ' ' +
               d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
    }

    function setCustomLabel() {
        const opt = periodSelect.querySelector('option[value="custom"]');
        const { dateFrom, dateTo } = state.filter;
        if (!dateFrom && !dateTo) { opt.textContent = 'Personalizado…'; return; }
        opt.textContent = (dateFrom ? fmtShort(dateFrom) : '…') + ' → ' + (dateTo ? fmtShort(dateTo) : 'ahora');
    }

    function applyPeriod(value) {
        const now = new Date();
        let from = null, to = null;
        switch (value) {
            case 'session': from = new Date(state.settings.sessionStart || now); break;
            case '1h': from = new Date(now.getTime() - 3600 * 1000); break;
            case 'today': from = startOfDay(now); break;
            case 'yesterday': to = startOfDay(now); from = new Date(to.getTime() - 86400 * 1000); break;
            case '7d': from = new Date(now.getTime() - 7 * 86400 * 1000); break;
        }
        state.filter.dateFrom = from;
        state.filter.dateTo = to;
        periodSelect.classList.toggle('filter-active', value !== 'all');
        render();
    }

    function toLocalInput(d) {
        if (!d) return '';
        const off = d.getTimezoneOffset() * 60000;
        return new Date(d.getTime() - off).toISOString().slice(0, 16);
    }

    function openPeriodPopover() {
        els.inputDateFrom.value = toLocalInput(state.filter.dateFrom);
        els.inputDateTo.value = toLocalInput(state.filter.dateTo);
        periodPopover.classList.remove('hidden');
    }

    function closePeriodPopover() {
        periodPopover.classList.add('hidden');
    }

    if (periodSelect) {
        periodSelect.addEventListener('change', () => {
            if (periodSelect.value === 'custom') {
                openPeriodPopover();
            } else {
                closePeriodPopover();
                applyPeriod(periodSelect.value);
                const opt = periodSelect.querySelector('option[value="custom"]');
                opt.textContent = 'Personalizado…';
            }
        });
        // Volver a abrir el panel si ya estaba en "Personalizado"
        periodSelect.addEventListener('mousedown', () => {
            if (periodSelect.value === 'custom' && periodPopover.classList.contains('hidden')) {
                setTimeout(openPeriodPopover, 0);
            }
        });

        const applyCustom = () => {
            state.filter.dateFrom = els.inputDateFrom.value ? new Date(els.inputDateFrom.value) : null;
            state.filter.dateTo = els.inputDateTo.value ? new Date(els.inputDateTo.value) : null;
            const any = state.filter.dateFrom || state.filter.dateTo;
            periodSelect.value = any ? 'custom' : 'all';
            periodSelect.classList.toggle('filter-active', !!any);
            setCustomLabel();
            render();
        };
        els.inputDateFrom.addEventListener('change', applyCustom);
        els.inputDateTo.addEventListener('change', applyCustom);
        document.getElementById('btn-period-ok').addEventListener('click', () => { applyCustom(); closePeriodPopover(); });
        document.getElementById('btn-period-clear').addEventListener('click', () => {
            els.inputDateFrom.value = '';
            els.inputDateTo.value = '';
            applyCustom();
            closePeriodPopover();
        });
        // Cerrar al hacer clic afuera
        document.addEventListener('mousedown', (e) => {
            if (!periodPopover.classList.contains('hidden') && !e.target.closest('.period-group')) {
                closePeriodPopover();
                if (!state.filter.dateFrom && !state.filter.dateTo) periodSelect.value = 'all';
            }
        });
    }

    // Botón para Mostrar/Ocultar Menú del Medio (Filtros) y maximizar espacio de chats
    if (els.btnToggleToolbar) {
        els.btnToggleToolbar.addEventListener('click', () => {
            state.toolbarVisible = !state.toolbarVisible;
            if (els.mainToolbar) els.mainToolbar.classList.toggle('hidden', !state.toolbarVisible);
            syncHeaderToggles();
            try {
                localStorage.setItem('streamdonations_toolbar_visible', state.toolbarVisible);
            } catch (e) {}
            showToast(state.toolbarVisible ? 'Barra de filtros visible' : 'Barra de filtros ocultada (más espacio de chat)', 'info');
        });
    }

    // Botón para alternar entre "Chats Pendientes" e "Historial de Chats Leídos"
    if (els.btnToggleReadView) {
        els.btnToggleReadView.addEventListener('click', () => {
            setSavedView(false);
            state.showOnlyRead = !state.showOnlyRead;
            if (state.showOnlyRead) {
                els.btnToggleReadView.classList.add('active-archive');
                if (els.readViewIcon) els.readViewIcon.className = 'fa-solid fa-inbox';
                if (els.readViewText) els.readViewText.textContent = 'Ver pendientes';
            } else {
                els.btnToggleReadView.classList.remove('active-archive');
                if (els.readViewIcon) els.readViewIcon.className = 'fa-solid fa-box-archive';
                if (els.readViewText) els.readViewText.textContent = 'Leídas';
            }
            render();
        });
    }

    // Vista "Guardados" (las guardadas, estén leídas o no)
    function setSavedView(on) {
        state.showOnlySaved = !!on;
        const b = document.getElementById('btn-toggle-saved-view');
        if (b) { b.classList.toggle('active-archive', state.showOnlySaved); b.setAttribute('aria-pressed', state.showOnlySaved ? 'true' : 'false'); }
        const tx = document.getElementById('saved-view-text');
        if (tx) tx.textContent = state.showOnlySaved ? 'Ver pendientes' : 'Guardados';
    }
    const btnSavedView = document.getElementById('btn-toggle-saved-view');
    if (btnSavedView) {
        btnSavedView.addEventListener('click', () => {
            const on = !state.showOnlySaved;
            if (on && state.showOnlyRead) {
                state.showOnlyRead = false;
                els.btnToggleReadView.classList.remove('active-archive');
                if (els.readViewIcon) els.readViewIcon.className = 'fa-solid fa-box-archive';
                if (els.readViewText) els.readViewText.textContent = 'Leídas';
            }
            setSavedView(on);
            render();
        });
    }

    // "Vista OBS": en lugar de la lista del panel, la página de OBS tal cual la ve tu público
    function applyObsEmbed() {
        const on = state.layout === 'obs' && !personalView();
        paintSyncPause();
        // Al volver de tu lista personal, OBS vuelve a seguir los filtros de arriba
        if (on && applyObsEmbed.was === false) setTimeout(() => mirrorToObs(), 0);
        applyObsEmbed.was = on;
        { const pg = document.querySelector('.period-group'); if (pg) pg.classList.toggle('hidden', on); } // el período es solo para tu lista
        $('obs-embed').classList.toggle('hidden', !on);
        els.feedWrapper.classList.toggle('hidden', on);
        const f = $('obs-embed-frame');
        if (on && !f.dataset.src) {
            f.dataset.src = '1';
            f.addEventListener('load', () => { f.dataset.loaded = '1'; setTimeout(() => { sendObsStyle(); forceGoalSync && forceGoalSync(); syncUnreadToOverlay(); if (obsFilterShared) overlayPost(Object.assign({ type: 'SET_FILTER' }, obsFilterShared)); }, 120); }, { once: true });
            f.src = 'obs.html#embed=1';
        }
    }
    setTimeout(applyObsEmbed, 0);

    // Botones para elegir qué columnas ver en la vista dividida (con la cantidad de pendientes)
    function renderColumnChips(filtered) {
        const wrap = document.getElementById('column-chips');
        if (!wrap) return;
        wrap.classList.toggle('hidden', state.layout !== 'split');
        if (state.layout !== 'split') return;
        const cols = state.settings.splitColumns || [];
        wrap.innerHTML = '<span class="chips-label">Columnas:</span>' + visiblePlatforms().map(k => {
            const n = filtered.filter(d => platformKey(d.platform) === k).length;
            return `<button type="button" class="col-chip ${k} ${cols.includes(k) ? 'active' : ''}" data-col="${k}" title="${cols.includes(k) ? 'Quitar' : 'Mostrar'} la columna de ${PLATFORMS[k].label}">
                <i class="${PLATFORMS[k].icon}"></i> ${PLATFORMS[k].label}${n ? ` <span class="chip-count">${n}</span>` : ''}</button>`;
        }).join('');
    }
    document.getElementById('column-chips').addEventListener('click', (e) => {
        const chip = e.target.closest('[data-col]');
        if (!chip) return;
        const k = chip.dataset.col;
        const cols = new Set(state.settings.splitColumns || []);
        if (cols.has(k)) cols.delete(k); else cols.add(k);
        state.settings.splitColumns = PLATFORM_KEYS.filter(x => cols.has(x));
        persistSettings();
        render();
        mirrorToObs();
    });


    // Toggles for Sound & TTS (íconos del encabezado)
    function syncHeaderToggles() {
        els.btnToggleSound.classList.toggle('active', state.soundEnabled);
        els.soundIcon.className = state.soundEnabled ? 'fa-solid fa-volume-high' : 'fa-solid fa-volume-xmark';
        els.btnToggleSound.title = 'Sonido de alerta: ' + (state.soundEnabled ? 'activado' : 'desactivado');

        els.btnToggleTts.classList.toggle('active', state.ttsEnabled);
        els.ttsIcon.className = state.ttsEnabled ? 'fa-solid fa-comment-dots' : 'fa-solid fa-comment-slash';
        els.btnToggleTts.title = 'Lectura en voz alta: ' + (state.ttsEnabled ? 'activada' : 'desactivada');

        if (els.btnToggleToolbar) {
            els.btnToggleToolbar.classList.toggle('active', state.toolbarVisible);
            els.btnToggleToolbar.title = 'Barra de filtros: ' + (state.toolbarVisible ? 'visible' : 'oculta');
        }
    }

    els.btnToggleSound.addEventListener('click', () => {
        initAudioContext();
        state.soundEnabled = !state.soundEnabled;
        state.settings.soundEnabled = state.soundEnabled;
        persistSettings();
        syncHeaderToggles();
        if (state.soundEnabled) {
            playDonationSound('tier-yellow');
            showToast('Sonido activado', 'info');
        } else {
            showToast('Sonido desactivado', 'info');
        }
    });

    els.btnToggleTts.addEventListener('click', () => {
        initAudioContext();
        state.ttsEnabled = !state.ttsEnabled;
        state.settings.ttsEnabled = state.ttsEnabled;
        persistSettings();
        syncHeaderToggles();
        if (state.ttsEnabled) {
            speakText(UI_EN ? 'Read aloud on.' : 'Lectura en voz alta activada.');
            showToast('Lectura en voz alta activada', 'info');
        } else {
            stopAllSpeech();
            showToast('Lectura en voz alta desactivada', 'info');
        }
    });

    // Toggle Simulación desde Opciones
    // (El interruptor del simulador se aplica al tocar "Guardar cambios", como el resto de las opciones)

    // Clear & Mark Read Buttons
    // Acciones masivas: piden un segundo toque (un click de más en pleno directo borraba toda la fila)
    function confirmTwice(btn, text) {
        if (btn.dataset.sure === '1') { btn.dataset.sure = ''; btn.classList.remove('confirm'); if (btn.dataset.orig) btn.innerHTML = btn.dataset.orig; return true; }
        btn.dataset.orig = btn.innerHTML; btn.dataset.sure = '1'; btn.classList.add('confirm');
        btn.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> ' + escapeHTML(text);
        clearTimeout(btn._sureT);
        btn._sureT = setTimeout(() => { if (btn.dataset.sure === '1') { btn.dataset.sure = ''; btn.classList.remove('confirm'); btn.innerHTML = btn.dataset.orig; } }, 4000);
        return false;
    }
    els.btnMarkAllRead.addEventListener('click', () => {
        if (!state.showOnlyRead) {
            // Solo las que estás viendo (respeta el filtro de plataforma)
            const pf = state.filter.platform || 'all';
            const unread = state.donations.filter(d => !d.isRead && !d.blocked && (!state.showOnlySaved || d.saved) && (pf === 'all' || platformKey(d.platform) === pf));
            if (unread.length === 0) {
                showToast('No hay chats pendientes para marcar', 'info');
                return;
            }
            if (!confirmTwice(els.btnMarkAllRead, `¿Marcar ${unread.length} como leídas? Tocá de nuevo`)) return;
            unread.forEach(d => { d.isRead = true; dismissOverlayAlert(d.id); });
            saveDonationsToStorage();
            render();
            showToast(`Se marcaron ${unread.length} chats como leídos y archivados`, 'success');
        } else {
            const read = state.donations.filter(d => d.isRead);
            if (read.length === 0) {
                showToast('No hay chats leídos en el historial', 'info');
                return;
            }
            if (!confirmTwice(els.btnMarkAllRead, `¿Volver ${read.length} a pendientes? Tocá de nuevo`)) return;
            read.forEach(d => d.isRead = false);
            saveDonationsToStorage();
            render();
            showToast(`Se restauraron ${read.length} chats a pendientes`, 'success');
        }
    });

    // "Marcar todo leído" de cada columna de plataforma
    document.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-mark-platform]');
        if (!btn) return;
        const k = btn.dataset.markPlatform;
        const info = platformInfo(k);
        const unread = state.donations.filter(d => platformKey(d.platform) === k && !d.isRead);
        if (unread.length === 0) {
            showToast(`No hay ${info.unit} de ${info.label} pendientes`, 'info');
            return;
        }
        unread.forEach(d => { d.isRead = true; dismissOverlayAlert(d.id); });
        saveDonationsToStorage();
        render();
        showToast(`Se marcaron ${unread.length} de ${info.label} como leídos`, 'success');
    });

    if (els.btnMarkUnifiedRead) {
        els.btnMarkUnifiedRead.addEventListener('click', () => {
            const unread = state.donations.filter(d => !d.isRead);
            if (unread.length === 0) {
                showToast('No hay chats pendientes para marcar', 'info');
                return;
            }
            unread.forEach(d => {
                d.isRead = true;
                dismissOverlayAlert(d.id);
            });
            dismissOverlayAlert('all');
            saveDonationsToStorage();
            render();
            showToast(`Se marcaron ${unread.length} chats como leídos`, 'success');
        });
    }

    // Modals & Settings: ver bloque "CONFIGURACIÓN" más abajo

    els.btnResetData.addEventListener('click', async () => {
        if (await askConfirm('¿Estás seguro de borrar todos los datos de donaciones registrados?')) {
            state.donations = [];
            saveDonationsToStorage();
            dismissOverlayAlert('all');
            render();
            closeSettings();
            showToast('Datos reiniciados', 'info');
        }
    });

    // ==========================================================================
    // GESTOR DE BASE DE DATOS DE CHATS (Guardar, Levantar, Editar)
    // ==========================================================================

    function openDbModal() {
        switchDbTab('visual');
        if (els.dbEditForm) els.dbEditForm.classList.add('hidden');
        renderDbList();
        renderDbJson();
        if (els.modalDb) els.modalDb.classList.remove('hidden');
    }

    function closeDbModal() {
        if (els.modalDb) els.modalDb.classList.add('hidden');
        if (els.dbEditForm) els.dbEditForm.classList.add('hidden');
    }

    function switchDbTab(tabName) {
        if (tabName === 'visual') {
            if (els.dbTabVisual) els.dbTabVisual.classList.add('active');
            if (els.dbTabJson) els.dbTabJson.classList.remove('active');
            if (els.dbViewVisual) els.dbViewVisual.classList.remove('hidden');
            if (els.dbViewJson) els.dbViewJson.classList.add('hidden');
            renderDbList();
        } else {
            if (els.dbTabJson) els.dbTabJson.classList.add('active');
            if (els.dbTabVisual) els.dbTabVisual.classList.remove('active');
            if (els.dbViewJson) els.dbViewJson.classList.remove('hidden');
            if (els.dbViewVisual) els.dbViewVisual.classList.add('hidden');
            renderDbJson();
        }
    }

    function renderDbJson() {
        if (els.dbJsonTextarea) {
            els.dbJsonTextarea.value = JSON.stringify(state.donations, null, 2);
        }
    }

    function renderDbList() {
        if (!els.dbChatsList) return;

        const searchQuery = (els.dbInputSearch ? els.dbInputSearch.value : '').toLowerCase().trim();
        const platformFilter = els.dbSelectFilterPlatform ? els.dbSelectFilterPlatform.value : 'all';
        const statusFilter = els.dbSelectFilterStatus ? els.dbSelectFilterStatus.value : 'all';

        // Filtrar donaciones para la visualización en la BD
        // Búsqueda sin importar tildes ni mayúsculas; también por monto
        const fold = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const q = fold(searchQuery);
        const dFrom = $('db-date-from') && $('db-date-from').value ? new Date($('db-date-from').value + 'T00:00:00').getTime() : null;
        const dTo = $('db-date-to') && $('db-date-to').value ? new Date($('db-date-to').value + 'T23:59:59.999').getTime() : null;
        const minAmt = $('db-min-amount') && $('db-min-amount').value !== '' ? Number($('db-min-amount').value) : null;
        const sort = $('db-sort') ? $('db-sort').value : 'new';
        const filtered = state.donations.filter(d => {
            if (q) {
                const hay = fold(d.nick) + '\n' + fold(d.message) + '\n' + fold(d.formattedAmount || d.amount);
                if (!hay.includes(q)) return false;
            }
            if (platformFilter !== 'all' && d.platform !== platformFilter) return false;
            if (statusFilter === 'unread' && d.isRead) return false;
            if (statusFilter === 'read' && !d.isRead) return false;
            if (statusFilter === 'saved' && !d.saved) return false;
            if (dFrom !== null && !(d.timestamp >= dFrom)) return false;
            if (dTo !== null && !(d.timestamp <= dTo)) return false;
            if (minAmt !== null && Number.isFinite(minAmt) && !((toARS(d) != null && !isNaN(toARS(d)) ? toARS(d) : Number(d.amount) || 0) >= minAmt)) return false;
            return true;
        });
        const cmp = { new: (a, b) => (b.timestamp || 0) - (a.timestamp || 0), old: (a, b) => (a.timestamp || 0) - (b.timestamp || 0),
            amount: (a, b) => ((toARS(b) || Number(b.amount) || 0) - (toARS(a) || Number(a.amount) || 0)), nick: (a, b) => String(a.nick || '').localeCompare(String(b.nick || ''), 'es') };
        filtered.sort(cmp[sort] || cmp.new);
        const anyFilter = !!(q || platformFilter !== 'all' || statusFilter !== 'all' || dFrom !== null || dTo !== null || minAmt !== null);
        if ($('db-result-count')) $('db-result-count').textContent = anyFilter ? `${filtered.length} de ${state.donations.length}` : `${state.donations.length}`;
        if ($('db-btn-clear-filters')) $('db-btn-clear-filters').disabled = !anyFilter;
        // Resalta lo buscado (sobre el texto ya escapado)
        const mark = (raw) => {
            const safe = escapeHTML(raw);
            if (!q) return safe;
            const f = fold(raw); let out = '', i = 0, k;
            // se recorre el texto original para no romper tildes ni entidades
            const src = String(raw);
            while ((k = f.indexOf(q, i)) !== -1) { out += escapeHTML(src.slice(i, k)) + '<mark>' + escapeHTML(src.slice(k, k + q.length)) + '</mark>'; i = k + q.length; }
            return f.length === src.length ? out + escapeHTML(src.slice(i)) : safe;
        };

        // Actualizar estadísticas de la base de datos
        const total = state.donations.length;
        const unread = state.donations.filter(d => !d.isRead).length;
        const read = total - unread;
        const totalMoney = state.donations.reduce((sum, d) => sum + (parseFloat(d.amount) || 0), 0);

        if (els.dbStatCount) els.dbStatCount.innerHTML = `<i class="fa-solid fa-message"></i> ${total} chats`;
        if (els.dbStatUnread) els.dbStatUnread.innerHTML = `<i class="fa-solid fa-clock"></i> ${unread} pendientes`;
        if (els.dbStatRead) els.dbStatRead.innerHTML = `<i class="fa-solid fa-check"></i> ${read} leídos`;
        if (els.dbStatTotalMoney) els.dbStatTotalMoney.innerHTML = `<i class="fa-solid fa-coins"></i> Total: $${totalMoney.toLocaleString('es-AR')}`;

        if (els.dbFooterStatus) {
            els.dbFooterStatus.innerHTML = state.settings.autoSaveDb !== false
                ? `<i class="fa-solid fa-circle-check" style="color:#10B981;"></i> <span>Auto-guardado activo: ${total} chats guardados en este navegador.</span>`
                : `<i class="fa-solid fa-circle-pause" style="color:#F59E0B;"></i> <span>Auto-guardado desactivado.</span>`;
        }

        if (filtered.length === 0) {
            els.dbChatsList.innerHTML = `
                <div style="text-align: center; padding: 40px 20px; color: var(--text-muted);">
                    <i class="fa-solid fa-database" style="font-size: 2.2rem; margin-bottom: 10px; opacity: 0.4;"></i>
                    <p style="font-size: 0.95rem; font-weight: 600;">No se encontraron chats</p>
                    <small style="opacity: 0.7;">${state.donations.length === 0 ? 'La base de datos está vacía. Recibe donaciones o presiona "Nuevo Chat".' : 'Ningún registro coincide con los filtros aplicados.'}</small>
                </div>
            `;
            return;
        }

        els.dbChatsList.innerHTML = filtered.map(d => {
            const dateStr = d.timestamp ? new Date(d.timestamp).toLocaleString('es-AR', {
                day: '2-digit', month: '2-digit', year: 'numeric',
                hour: '2-digit', minute: '2-digit'
            }) : 'Fecha desconocida';

            const platformLabel = platformInfo(d.platform).label;
            const formattedAmt = d.formattedAmount || ('$' + (d.amount || 0).toLocaleString('es-AR'));

            return `
                <div class="db-item ${platformKey(d.platform)} ${d.isRead ? 'is-read' : ''}" data-id="${d.id}">
                    <div class="db-item-left">
                        <span class="db-item-platform-tag ${platformKey(d.platform)}">${platformLabel}</span>
                        <div class="db-item-info">
                            <div class="db-item-header">
                                <span class="db-item-nick">${mark(d.nick || 'Anónimo')}</span>${d.saved ? '<i class="fa-solid fa-bookmark db-saved-ico" title="Guardada"></i>' : ''}
                                <span class="db-item-amount">${formattedAmt}</span>
                                <span class="db-item-date">${dateStr}</span>
                            </div>
                            <div class="db-item-msg" title="${escapeHTML(d.message || '')}">
                                ${d.message ? mark(d.message) : '(Sin mensaje)'}
                            </div>
                        </div>
                    </div>
                    <div class="db-item-right">
                        <span class="db-status-pill ${d.isRead ? 'read' : 'unread'}" data-act="db-toggle" data-id="${d.id}" title="Clic para alternar estado">
                            ${d.isRead ? '<i class="fa-solid fa-check"></i> Leído' : '<i class="fa-solid fa-clock"></i> Pendiente'}
                        </span>
                        <button class="db-item-btn" data-act="db-edit" data-id="${d.id}" title="Editar este registro">
                            <i class="fa-solid fa-pen"></i>
                        </button>
                        <button class="db-item-btn btn-delete" data-act="db-delete" data-id="${d.id}" title="Eliminar de la base de datos">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    </div>
                </div>
            `;
        }).join('');
    }

    // Exportar base de datos a archivo .json descargable
    // Exportar a planilla (.csv con ; para Excel en español, con BOM para que respete las tildes)
    function csvCell(v) {
        // Todo salto de línea (también un \r suelto) pasa a espacio: así nadie arma una fila nueva desde un mensaje
        let t = String(v == null ? '' : v).replace(/\r\n|[\r\n\u2028\u2029]/g, ' ');
        // Si la planilla se abre separando por coma (Excel en inglés), "x,=1+1" sería otra celda con fórmula
        t = t.replace(/([,;\t])([=+\-@])/g, "$1'$2");
        if (/^\s*[=+\-@\t]/.test(t)) t = "'" + t; // evita que Excel lo tome como fórmula
        // Siempre entre comillas: una coma o un ; dentro del texto no crean otra celda
        return '"' + t.replace(/"/g, '""') + '"';
    }
    function exportDonationsCSV(range) {
        let list = state.donations.slice();
        if (range === 'session') list = sessionDonations();
        else if (range === 'today') { const t0 = startOfDay(new Date()).getTime(); list = list.filter(d => d.timestamp >= t0); }
        else if (range === 'view') list = getFilteredDonations();
        list = list.filter(d => !d.isTest).sort((a, b) => a.timestamp - b.timestamp);
        if (!list.length) { showToast('No hay donaciones para exportar', 'info'); return; }
        const pad = n => String(n).padStart(2, '0');
        const head = ['Fecha', 'Hora', 'Plataforma', 'Usuario', 'Monto', 'Moneda', 'Monto en pesos (aprox.)', 'Mensaje', 'Leída', 'Bloqueado', 'Guardada'];
        const rows = list.map(d => {
            const dt = new Date(d.timestamp);
            const ars = toARS(d);
            return [
                `${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}/${dt.getFullYear()}`,
                `${pad(dt.getHours())}:${pad(dt.getMinutes())}`,
                platformInfo(d.platform).label, d.nick,
                String(Math.round((d.amount || 0) * 100) / 100).replace('.', ','), d.currency,
                ars == null || isNaN(ars) ? '' : String(Math.round(ars)), d.message,
                d.isRead ? 'Sí' : 'No', d.blocked ? 'Sí' : '', d.saved ? 'Sí' : ''
            ].map(csvCell).join(';');
        });
        const csv = '﻿' + head.join(';') + '\r\n' + rows.join('\r\n') + '\r\n';
        const now = new Date();
        const filename = `donaciones_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}.csv`;
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url; a.download = filename;
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        showToast(`Planilla "${filename}" guardada con ${list.length} donaciones`, 'success');
    }

    function exportDonationsToFile() {
        if (state.donations.length === 0) {
            showToast('No hay chats en la base de datos para exportar', 'info');
            return;
        }

        const now = new Date();
        const dateStr = now.toISOString().slice(0, 10) + '_' + String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0');
        const filename = `donaciones_chats_${dateStr}.json`;

        const exportData = {
            appName: 'StreamDonations',
            version: '2.0',
            exportedAt: now.toISOString(),
            totalChats: state.donations.length,
            donations: state.donations
        };

        const jsonStr = JSON.stringify(exportData, null, 2);
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showToast(`Archivo "${filename}" guardado con ${state.donations.length} chats`, 'success');
    }

    // Importar base de datos desde archivo .json seleccionado
    function importDonationsFromFile(file) {
        if (!file) return;

        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const parsed = JSON.parse(e.target.result);
                let incoming = [];

                if (Array.isArray(parsed)) {
                    incoming = parsed;
                } else if (parsed && Array.isArray(parsed.donations)) {
                    incoming = parsed.donations;
                } else {
                    showToast('El archivo no contiene un formato de chats válido', 'danger');
                    return;
                }

                if (incoming.length === 0) {
                    showToast('El archivo importado no contiene ninguna donación', 'info');
                    return;
                }

                // Normalizar cada donación importada
                const normalized = incoming.filter(x => x && typeof x === 'object').map(item => {
                    const amt = parseFloat(item.amount) || 0;
                    return {
                        id: item.id || ('don_imp_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5)),
                        platform: platformKey(item.platform),
                        nick: item.nick || 'Anónimo',
                        amount: amt,
                        currency: item.currency || 'ARS',
                        formattedAmount: item.formattedAmount || `$${amt.toLocaleString('es-AR')}`,
                        message: item.message || '',
                        timestamp: item.timestamp || Date.now(),
                        isRead: !!item.isRead,
                        tier: item.tier || tierFor(item.platform, amt, item.currency),
                        avatar: item.avatar || null,
                        saved: !!item.saved, blocked: !!item.blocked, isTest: !!item.isTest, mailH: item.mailH
                    };
                }).map(safeDonation);

                const replace = await askConfirm(
                    `Se encontraron ${normalized.length} chats en el archivo.\n\n` +
                    `¿Reemplazar todos los chats actuales con los del archivo, o sumar solo los que falten?`,
                    { ok: 'Reemplazar todo', cancel: 'Sumar los que faltan', danger: true, escape: null }
                );
                if (replace === null) return; // Escape o clic afuera: no se importa nada

                if (replace) {
                    state.donations = normalized;
                } else {
                    const currentIds = new Set(state.donations.map(d => d.id));
                    normalized.forEach(item => {
                        if (!currentIds.has(item.id)) {
                            state.donations.push(item);
                        }
                    });
                }

                const savedOk = saveDonationsToStorage();
                render();
                renderDbList();
                renderDbJson();
                syncUnreadToOverlay();

                if (savedOk === false) showToast('Se cargaron los chats pero no se pudieron guardar: el espacio de la app está lleno', 'error');
                else showToast(`Se levantaron correctamente ${normalized.length} chats desde el archivo`, 'success');
            } catch (err) {
                console.error('Error al leer el archivo JSON:', err);
                showToast('Error al parsear el archivo JSON: formato corrupto', 'danger');
            }
        };

        reader.readAsText(file);
    }

    // Funciones globales expuestas para los botones de la tabla BD
    window.dbToggleRead = function(id) {
        const item = state.donations.find(d => d.id === id);
        if (item) {
            item.isRead = !item.isRead;
            if (item.isRead) dismissOverlayAlert(id); else pushToOverlay(item);
            saveDonationsToStorage();
            render();
            renderDbList();
            renderDbJson();
        }
    };

    window.dbEditChat = function(id) {
        const item = state.donations.find(d => d.id === id);
        if (!item || !els.dbEditForm) return;

        if (els.dbEditId) els.dbEditId.value = item.id;
        if (els.dbEditNick) els.dbEditNick.value = item.nick || '';
        if (els.dbEditAmount) els.dbEditAmount.value = item.amount || 0;
        if (els.dbEditPlatform) els.dbEditPlatform.value = item.platform || 'ceneka';
        if (els.dbEditStatus) els.dbEditStatus.value = item.isRead ? 'read' : 'unread';
        if (els.dbEditMsg) els.dbEditMsg.value = item.message || '';
        if (els.dbFormTitle) els.dbFormTitle.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> Editar donación';

        els.dbEditForm.classList.remove('hidden');
        if (els.dbEditNick) els.dbEditNick.focus();
    };

    window.dbDeleteChat = async function(id) {
        const item = state.donations.find(d => d.id === id);
        const name = item ? item.nick : 'este registro';
        if (await askConfirm(`¿Eliminar la donación de "${name}" de la base de datos?`)) {
            state.donations = state.donations.filter(d => d.id !== id);
            dismissOverlayAlert(id);
            saveDonationsToStorage();
            render();
            renderDbList();
            renderDbJson();
            showToast('Registro eliminado de la base de datos', 'info');
        }
    };

    // Event listeners para controles del Gestor de Base de Datos
    if (els.btnOpenDb) els.btnOpenDb.addEventListener('click', openDbModal);
    if (els.cfgBtnOpenDb) {
        els.cfgBtnOpenDb.addEventListener('click', async () => {
            if (settingsDirty && !await askConfirm('Tenés cambios sin guardar en la configuración.\n\n¿Abrir la base de datos sin guardarlos?')) return;
            closeSettings();
            openDbModal();
        });
    }
    if (els.btnCloseDb) els.btnCloseDb.addEventListener('click', closeDbModal);
    if (els.btnCloseDbFooter) els.btnCloseDbFooter.addEventListener('click', closeDbModal);

    if (els.dbTabVisual) els.dbTabVisual.addEventListener('click', () => switchDbTab('visual'));
    if (els.dbTabJson) els.dbTabJson.addEventListener('click', () => switchDbTab('json'));

    if (els.dbInputSearch) els.dbInputSearch.addEventListener('input', renderDbList);
    if (els.dbSelectFilterPlatform) els.dbSelectFilterPlatform.addEventListener('change', renderDbList);
    if (els.dbSelectFilterStatus) els.dbSelectFilterStatus.addEventListener('change', renderDbList);
    ['db-date-from', 'db-date-to', 'db-min-amount', 'db-sort'].forEach(id => { if ($(id)) $(id).addEventListener(id === 'db-min-amount' ? 'input' : 'change', renderDbList); });
    if ($('db-btn-clear-filters')) $('db-btn-clear-filters').addEventListener('click', () => {
        els.dbInputSearch.value = ''; els.dbSelectFilterPlatform.value = 'all'; els.dbSelectFilterStatus.value = 'all';
        ['db-date-from', 'db-date-to', 'db-min-amount'].forEach(id => { $(id).value = ''; }); $('db-sort').value = 'new';
        renderDbList(); els.dbInputSearch.focus();
    });

    if (els.dbBtnExport) els.dbBtnExport.addEventListener('click', exportDonationsToFile);
    if ($('db-btn-export-csv')) $('db-btn-export-csv').addEventListener('click', () => exportDonationsCSV('all'));
    if ($('btn-export-csv')) $('btn-export-csv').addEventListener('click', () => exportDonationsCSV($('cfg-csv-range').value));
    if (els.dbBtnImportTrigger && els.dbFileInput) {
        els.dbBtnImportTrigger.addEventListener('click', () => els.dbFileInput.click());
        els.dbFileInput.addEventListener('change', (e) => {
            if (e.target.files && e.target.files.length > 0) {
                importDonationsFromFile(e.target.files[0]);
            }
            e.target.value = '';
        });
    }

    // Agregar nuevo chat manual
    if (els.dbBtnAddChat) {
        els.dbBtnAddChat.addEventListener('click', () => {
            if (els.dbEditId) els.dbEditId.value = '';
            if (els.dbEditNick) els.dbEditNick.value = '';
            if (els.dbEditAmount) els.dbEditAmount.value = '';
            if (els.dbEditPlatform) els.dbEditPlatform.value = 'ceneka';
            if (els.dbEditStatus) els.dbEditStatus.value = 'unread';
            if (els.dbEditMsg) els.dbEditMsg.value = '';
            if (els.dbFormTitle) els.dbFormTitle.innerHTML = '<i class="fa-solid fa-plus"></i> Nueva donación a mano';

            if (els.dbEditForm) {
                els.dbEditForm.classList.remove('hidden');
                if (els.dbEditNick) els.dbEditNick.focus();
            }
        });
    }

    // Guardar formulario de edición/creación
    if (els.dbBtnSaveForm) {
        els.dbBtnSaveForm.addEventListener('click', () => {
            const id = (els.dbEditId ? els.dbEditId.value : '').trim();
            const nick = (els.dbEditNick ? els.dbEditNick.value.trim() : '') || 'Anónimo';
            const amountNum = parseFloat(els.dbEditAmount ? els.dbEditAmount.value : 0) || 0;
            const platform = els.dbEditPlatform ? els.dbEditPlatform.value : 'ceneka';
            const isRead = els.dbEditStatus ? els.dbEditStatus.value === 'read' : false;
            const msg = els.dbEditMsg ? els.dbEditMsg.value.trim() : '';

            // Moneda: Bits para Twitch, KICKs para Kick; si se edita y no cambia de plataforma, se conserva la que tenía
            const defaultCurrency = platform === 'twitch' ? 'BITS' : (platform === 'kick' ? 'KICKS' : 'ARS');
            const existing = id ? state.donations.find(d => d.id === id) : null;
            const currency = existing && existing.platform === platform ? (existing.currency || defaultCurrency) : defaultCurrency;
            const tier = tierFor(platform, amountNum, currency);

            if (id) {
                // Editar existente
                const item = existing;
                if (item) {
                    // Pasa por la misma limpieza que todo lo demás (largo máximo, caracteres raros)
                    const clean = safeDonation({ id: item.id, nick, amount: amountNum, message: msg, platform, currency });
                    item.nick = clean.nick;
                    item.amount = clean.amount;
                    item.currency = currency;
                    item.formattedAmount = formatMoney(clean.amount, currency);
                    item.platform = platform;
                    const wasRead = item.isRead;
                    item.isRead = isRead;
                    item.message = clean.message;
                    item.tier = tier;

                    if (isRead) dismissOverlayAlert(id);
                    else if (wasRead && isVisiblePlatform(item.platform)) pushToOverlay(item);
                    showToast(`Chat de "${escapeHTML(nick)}" actualizado`, 'success');
                }
            } else {
                // Crear nuevo
                const newDonation = {
                    id: 'don_manual_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
                    platform: platform,
                    nick: nick,
                    amount: amountNum,
                    currency: currency,
                    formattedAmount: formatMoney(amountNum, currency),
                    message: msg,
                    timestamp: Date.now(),
                    isRead: isRead,
                    tier: tier,
                    avatar: null
                };
                Object.assign(newDonation, safeDonation(newDonation)); // misma limpieza que todo lo demás
                state.donations.unshift(newDonation);
                if (!isRead) pushToOverlay(newDonation);
                showToast(`Nuevo chat de "${escapeHTML(nick)}" registrado`, 'success');
            }

            saveDonationsToStorage();
            render();
            renderDbList();
            renderDbJson();

            if (els.dbEditForm) els.dbEditForm.classList.add('hidden');
        });
    }

    if (els.dbBtnCancelForm) {
        els.dbBtnCancelForm.addEventListener('click', () => {
            if (els.dbEditForm) els.dbEditForm.classList.add('hidden');
        });
    }

    if (els.dbBtnCancelEdit) {
        els.dbBtnCancelEdit.addEventListener('click', () => {
            if (els.dbEditForm) els.dbEditForm.classList.add('hidden');
        });
    }

    // Botones del editor JSON
    if (els.dbBtnSaveJson) {
        els.dbBtnSaveJson.addEventListener('click', () => {
            if (!els.dbJsonTextarea) return;
            try {
                const parsed = JSON.parse(els.dbJsonTextarea.value);
                let incoming = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.donations) ? parsed.donations : null);

                if (!incoming) {
                    showToast('El JSON debe ser un array de donaciones [ { ... } ]', 'danger');
                    return;
                }

                state.donations = incoming.filter(x => x && typeof x === 'object').map(item => {
                    const amt = parseFloat(item.amount) || 0;
                    return {
                        id: item.id || ('don_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5)),
                        platform: platformKey(item.platform),
                        nick: item.nick || 'Anónimo',
                        amount: amt,
                        currency: item.currency || 'ARS',
                        formattedAmount: item.formattedAmount || `$${amt.toLocaleString('es-AR')}`,
                        message: item.message || '',
                        timestamp: item.timestamp || Date.now(),
                        isRead: !!item.isRead,
                        tier: item.tier || tierFor(item.platform, amt, item.currency),
                        avatar: item.avatar || null,
                        saved: !!item.saved, blocked: !!item.blocked, isTest: !!item.isTest, mailH: item.mailH
                    };
                }).map(safeDonation);

                saveDonationsToStorage();
                render();
                renderDbList();
                syncUnreadToOverlay();
                showToast(`Base de datos actualizada con ${state.donations.length} chats`, 'success');
            } catch (err) {
                console.error('Error de sintaxis JSON:', err);
                showToast('Error de sintaxis en el código JSON. Revisa comas y corchetes.', 'danger');
            }
        });
    }

    if (els.dbBtnFormatJson) {
        els.dbBtnFormatJson.addEventListener('click', () => {
            if (!els.dbJsonTextarea) return;
            try {
                const parsed = JSON.parse(els.dbJsonTextarea.value);
                els.dbJsonTextarea.value = JSON.stringify(parsed, null, 2);
                showToast('JSON formateado correctamente', 'info');
            } catch (err) {
                showToast('No se pudo formatear: el JSON tiene errores de sintaxis', 'danger');
            }
        });
    }

    if (els.dbBtnCopyJson) {
        els.dbBtnCopyJson.addEventListener('click', () => {
            if (!els.dbJsonTextarea) return;
            navigator.clipboard.writeText(els.dbJsonTextarea.value)
                .then(() => showToast('Código JSON copiado al portapapeles', 'success'))
                .catch(() => showToast('No se pudo copiar al portapapeles', 'danger'));
        });
    }

    if (els.dbBtnClearAll) {
        els.dbBtnClearAll.addEventListener('click', async () => {
            if (await askConfirm('¿Estás seguro de vaciar toda la base de datos de chats? Esta acción no se puede deshacer.')) {
                state.donations = [];
                saveDonationsToStorage();
                dismissOverlayAlert('all');
                render();
                renderDbList();
                renderDbJson();
                showToast('Base de datos vaciada por completo', 'info');
            }
        });
    }

    // ==========================================================================
    // META DE DONACIONES (opcional)
    // ==========================================================================
    function goalDonations() {
        const start = state.settings.goalStart || 0;
        // Las pruebas también suman (para poder probar la meta); al borrarse, la meta vuelve sola a lo real
        return state.donations.filter(d => d.timestamp >= start);
    }

    function goalState() {
        const gl = goalDonations();
        const sum = summarize(gl);
        const target = parseFloat(state.settings.goalTarget) || 0;
        const current = sum.ars;
        const percent = target > 0 ? Math.floor((current / target) * 100) : 0;
        return {
            enabled: !!state.settings.goalEnabled && target > 0,
            title: state.settings.goalTitle || 'Meta',
            current: current,
            target: target,
            percent: percent,
            currentText: formatARS(current),
            targetText: formatARS(target),
            hasTests: gl.some(d => d.isTest)
        };
    }

    var lastGoalPayload = '';
    function updateGoal() {
        const g = goalState();
        const bar = document.getElementById('goal-bar');
        if (bar) {
            bar.classList.toggle('hidden', !g.enabled);
            if (g.enabled) {
                document.getElementById('goal-title').textContent = g.hasTests ? g.title + ' ' + T('(incluye pruebas)') : g.title;
                document.getElementById('goal-numbers').textContent = `${g.currentText} / ${g.targetText}`;
                document.getElementById('goal-percent').textContent = `${g.percent}%`;
                document.getElementById('goal-fill').style.width = Math.min(100, g.percent) + '%';
                bar.classList.toggle('complete', g.percent >= 100);
            }
        }

        // Enviar a la ventana de OBS (solo si cambió algo)
        const payload = {
            enabled: g.enabled && state.settings.goalShowInObs !== false,
            title: g.title,
            current: g.current,
            target: g.target,
            percent: g.percent,
            currentText: g.currentText,
            targetText: g.targetText
        };
        const json = JSON.stringify(payload);
        if (json === lastGoalPayload) return;
        lastGoalPayload = json;
        try { localStorage.setItem('obs_goal_state', json); } catch (e) {}
        overlayPost({ type: 'GOAL_UPDATE', data: payload });
        wsGoal = payload;
        obsWsSend({ type: 'GOAL_UPDATE', data: payload });
    }

    function forceGoalSync() {
        lastGoalPayload = '';
        updateGoal();
    }

    // ==========================================================================
    // RESUMEN DEL DIRECTO / NUEVO DIRECTO
    // ==========================================================================
    function sessionDonations() {
        const start = state.settings.sessionStart || 0;
        return state.donations.filter(d => !d.isTest && d.timestamp >= start);
    }

    function renderSessionModal() {
        const list = sessionDonations();
        const since = new Date(state.settings.sessionStart || Date.now());
        document.getElementById('session-since').textContent =
            'Desde el ' + since.toLocaleDateString('es-AR') + ' a las ' + since.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
        document.getElementById('session-count').textContent = list.length;
        const sessWrap = document.getElementById('session-platform-stats');
        if (sessWrap) {
            sessWrap.innerHTML = activePlatforms().map(k => {
                const sub = list.filter(d => platformKey(d.platform) === k);
                return `<div class="session-stat ${k}"><span class="session-stat-label">${k === 'youtube' ? 'Super Chats' : PLATFORMS[k].label}</span><span class="session-stat-value">${escapeHTML(formatSummary(summarize(sub)))}</span></div>`;
            }).join('');
        }
        document.getElementById('session-total').textContent = formatSummary(summarize(list));

        const top = topDonors(list, 5);
        const ol = document.getElementById('session-top');
        ol.innerHTML = top.length
            ? top.map(t => `<li><span class="session-top-nick">${escapeHTML(t.nick)} <span class="platform-tag ${platformKey(t.platform)}">${platformInfo(t.platform).label}</span></span><span class="session-top-amount">${escapeHTML(formatSummary(t.sum))}</span></li>`).join('')
            : '<li class="session-empty">Todavía no hay donaciones en este directo.</li>';
        // La donación más grande del directo
        const big = list.filter(d => !d.blocked).reduce((m, d) => (toARS(d) || 0) > (m ? toARS(m) || 0 : -1) ? d : m, null);
        const bEl = document.getElementById('session-biggest');
        if (bEl) bEl.innerHTML = big ? `<i class="fa-solid fa-trophy"></i> Donación más grande: <strong>${escapeHTML(big.nick)}</strong> · ${escapeHTML(big.formattedAmount)}` : '';
    }

    function sessionSummaryText() {
        const list = sessionDonations();
        const since = new Date(state.settings.sessionStart || Date.now());
        const lines = [
            `Resumen del directo (${since.toLocaleDateString('es-AR')})`,
            `Donaciones: ${list.length} · Total: ${formatSummary(summarize(list))}`,
            activePlatforms().map(k => `${k === 'youtube' ? 'Super Chats' : PLATFORMS[k].label}: ${formatSummary(summarize(list.filter(d => platformKey(d.platform) === k)))}`).join(' · ')
        ];
        const top = topDonors(list, 5);
        if (top.length) {
            lines.push('¡Gracias! ' + top.map(t => `${t.nick} (${formatSummary(t.sum)})`).join(', '));
        }
        return lines.join('\n');
    }

    // Datos del resumen para mostrarlo en OBS o guardarlo como imagen (sin mails ni mensajes: solo nicks y montos)
    function sessionSummaryData() {
        const list = sessionDonations();
        const since = new Date(state.settings.sessionStart || Date.now());
        const big = list.filter(d => !d.blocked).reduce((m, d) => (toARS(d) || 0) > (m ? toARS(m) || 0 : -1) ? d : m, null);
        return {
            date: since.toLocaleDateString('es-AR'),
            count: list.length,
            total: formatSummary(summarize(list)),
            plats: activePlatforms().map(k => { const sub = list.filter(d => platformKey(d.platform) === k); return { k, label: k === 'youtube' ? 'Super Chats' : PLATFORMS[k].label, text: formatSummary(summarize(sub)), n: sub.length }; }).filter(x => x.n),
            top: topDonors(list, 5).map(t => ({ nick: String(t.nick || '').slice(0, 40), k: platformKey(t.platform), text: formatSummary(t.sum) })),
            big: big ? { nick: String(big.nick || '').slice(0, 40), text: big.formattedAmount } : null
        };
    }
    // "Mostrar en OBS": pantalla de agradecimiento con el resumen (queda hasta que la quitás)
    let summaryOnObs = false, wsSummary = null;
    function setSummaryOnObs(on) {
        summaryOnObs = !!on;
        const msg = on ? { type: 'SUMMARY_SHOW', data: sessionSummaryData() } : { type: 'SUMMARY_HIDE' };
        wsSummary = on ? msg : null;
        overlayPost(msg); obsWsSend(msg);
        const b = $('btn-session-obs');
        if (b) { b.classList.toggle('on', summaryOnObs); b.setAttribute('aria-pressed', summaryOnObs ? 'true' : 'false'); b.querySelector('span').textContent = summaryOnObs ? 'Quitar de OBS' : 'Mostrar en OBS'; }
    }
    // "Guardar imagen": el resumen como imagen (PNG) para compartir
    function saveSessionImage() {
        const s = sessionSummaryData();
        const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H;
        const g = c.getContext('2d');
        const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#140f2b'); bg.addColorStop(1, '#2a1240');
        g.fillStyle = bg; g.fillRect(0, 0, W, H);
        const font = (w, px) => `${w} ${px}px "Plus Jakarta Sans", "Segoe UI", sans-serif`;
        const fit = (t, max) => { t = String(t); while (g.measureText(t).width > max && t.length > 1) t = t.slice(0, -2) + '…'; return t; };
        g.textAlign = 'center'; g.fillStyle = '#C4B5FD'; g.font = font(700, 34); g.fillText('Resumen del directo · ' + s.date, W / 2, 110);
        g.fillStyle = '#fff'; g.font = font(800, 72); g.fillText('¡Gracias!', W / 2, 205);
        g.font = font(900, 96); g.fillStyle = '#4ADE80'; g.fillText(fit(s.total, W - 120), W / 2, 335);
        g.font = font(600, 34); g.fillStyle = '#E5E7EB'; g.fillText(s.count + (s.count === 1 ? ' donación' : ' donaciones'), W / 2, 390);
        const COL = { ceneka: '#F59E0B', youtube: '#EF4444', twitch: '#A855F7', kick: '#53FC18' };
        let y = 470;
        g.textAlign = 'left';
        s.plats.forEach(p => { g.fillStyle = COL[p.k] || '#888'; g.beginPath(); g.arc(150, y - 12, 10, 0, 7); g.fill(); g.fillStyle = '#D1D5DB'; g.font = font(600, 32); g.fillText(p.label, 175, y); g.textAlign = 'right'; g.fillStyle = '#fff'; g.font = font(800, 32); g.fillText(fit(p.text, 420), W - 140, y); g.textAlign = 'left'; y += 56; });
        y += 30; g.fillStyle = '#FCD34D'; g.font = font(800, 40); g.fillText('Top donadores', 140, y); y += 66;
        if (!s.top.length) { g.fillStyle = '#9CA3AF'; g.font = font(500, 32); g.fillText('Todavía no hay donaciones en este directo.', 140, y); }
        s.top.forEach((t, i) => { g.fillStyle = i === 0 ? '#FCD34D' : '#9CA3AF'; g.font = font(900, 36); g.fillText((i + 1) + '.', 140, y); g.fillStyle = '#fff'; g.font = font(700, 36); g.fillText(fit(t.nick, 520), 200, y); g.textAlign = 'right'; g.fillStyle = '#4ADE80'; g.fillText(fit(t.text, 300), W - 140, y); g.textAlign = 'left'; y += 64; });
        if (s.big) { y += 20; g.fillStyle = '#C4B5FD'; g.font = font(600, 30); g.fillText(fit('Donación más grande: ' + s.big.nick + ' · ' + s.big.text, W - 280), 140, y); }
        g.textAlign = 'center'; g.fillStyle = 'rgba(255,255,255,.35)'; g.font = font(600, 24); g.fillText('StreamDonations', W / 2, H - 50);
        c.toBlob(blob => {
            if (!blob) { showToast('No se pudo armar la imagen', 'warning'); return; }
            const d = new Date(), pad = n => String(n).padStart(2, '0');
            const name = `resumen_directo_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.png`;
            const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
            document.body.appendChild(a); a.click();
            setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
            showToast(`Imagen "${name}" guardada`, 'success');
        }, 'image/png');
    }

    function openSessionModal() {
        renderSessionModal();
        document.getElementById('modal-session').classList.remove('hidden');
    }

    function closeSessionModal() {
        document.getElementById('modal-session').classList.add('hidden');
    }

    async function startNewSession() {
        if (!await askConfirm('¿Empezar un nuevo directo?\n\nSe marcan como leídas todas las donaciones pendientes y el resumen arranca de cero. El historial no se borra.')) return;
        clearTestDonations();
        state.donations.forEach(d => { d.isRead = true; });
        dismissOverlayAlert('all');
        state.settings.sessionStart = Date.now();
        if (state.settings.goalResetOnSession) state.settings.goalStart = Date.now();
        persistSettings();
        saveDonationsToStorage();
        if (periodSelect && periodSelect.value === 'session') applyPeriod('session');
        render();
        renderSessionModal();
        showToast('¡Nuevo directo iniciado! Buen stream 🎙️', 'success');
    }

    // ==========================================================================
    // LEER SIGUIENTE (atajo: barra espaciadora) / REPETIR (R)
    // ==========================================================================
    function nextPending() {
        return state.donations
            .filter(d => !d.isRead && !belowMin(d, state.settings.minDisplayAmount)
                && (state.filter.platform === 'all' || d.platform === state.filter.platform))
            .sort((a, b) => a.timestamp - b.timestamp)[0];
    }

    // ---- "Replicar en OBS": qué donación estás viendo en el panel ----
    function mirrorFocus(id) {
        if (!mirrorActive() || state.settings.readMode !== true) return; // sin modo lectura no se destaca ninguna
        const msg = { type: 'FOCUS_ALERT', id: id || null };
        obsWsSend(msg);
        overlayPost(msg);
    }
    let heldReadId = null, heldTimer = null;
    function releaseHeld() { clearInterval(heldTimer); heldTimer = null; if (heldReadId) { const id = heldReadId; heldReadId = null; dismissOverlayAlert(id); } }
    function holdUntilSpoken(id) {
        releaseHeld();
        heldReadId = id;
        const start = Date.now();
        heldTimer = setInterval(() => { if (Date.now() - start > 1200 && (!ttsBusy() || Date.now() - start > 90000)) releaseHeld(); }, 300);
    }

    function readNext() {
        initAudioContext();
        const d = nextPending();
        if (!d) {
            window.closeFocusModal();
            showToast('No hay donaciones pendientes', 'info');
            return;
        }
        d.isRead = true;
        // Con "Replicar en OBS": se queda en OBS destacada mientras la voz la lee, y se va al terminar
        if (mirrorActive()) holdUntilSpoken(d.id); else dismissOverlayAlert(d.id);
        saveDonationsToStorage();
        render();
        state.lastReadId = d.id;
        window.openFocusModal(d.id);
        speakDonation(d, true, true);
        const left = state.donations.filter(x => !x.isRead).length;
        showToast(left ? `Quedan ${left} pendientes (Espacio = siguiente)` : 'Era la última pendiente', 'info');
    }

    function repeatLast() {
        const d = state.donations.find(x => x.id === (state.activeFocusId || state.lastReadId));
        if (d) speakDonation(d, true, true);
    }

    // ==========================================================================
    // PRUEBA DE ALERTAS
    // ==========================================================================
    const TEST_MSGS = {
        short: '¡Hola! Esta es una donación de prueba 👋',
        long: 'Esta es una donación de prueba con un mensaje largo, para ver cómo entra en la tarjeta cuando alguien escribe mucho: saludos a todo el chat, gracias por el directo de hoy y seguí así, que está buenísimo. ¡Abrazo grande!'
    };
    function segVal(id, def) { const g = document.getElementById(id); return (g && g.dataset.v) || def; }

    // "Prueba a medida": plataforma, monto, mensaje y nick elegidos en Configuración → Pruebas
    function sendCustomTest() {
        const plat = segVal('test-plat-seg', 'all');
        const list = plat === 'all' ? testPlatforms() : [plat];
        const am = segVal('test-amount-seg', 'normal');
        const mv = segVal('test-msg-seg', 'short');
        const custom = parseFloat($('test-amount').value);
        if (am === 'custom' && !(custom > 0)) { $('test-amount').focus(); showToast('Escribí el monto de la prueba', 'info'); return; }
        const nick = $('test-nick').value.trim() || T('Donante de prueba');
        initAudioContext();
        list.forEach((k, i) => setTimeout(() => {
            const amount = am === 'big' ? testBigAmount(k) : am === 'custom' ? custom : testNormalAmount(k);
            const message = mv === 'link' ? T('Mirá esto:') + ' ' + testLinkFor(k, false) : mv === 'none' ? '' : T(TEST_MSGS[mv] || TEST_MSGS.short);
            addDonation({ platform: k, nick, amount, currency: testCurrency(k), message, isTest: true });
        }, i * 1500));
        try { localStorage.setItem('sd_quicktest_done', '1'); } catch (e) {}
        if (window.closeTestMenu) window.closeTestMenu();
        showToast(list.length > 1 ? T('Mandando una prueba por plataforma') + ` (${list.length})` : T('Prueba enviada'), 'success');
    }

    // El mismo donante 3 veces seguidas: se ve subir el acumulado y aparecer el rango
    function sendRepeatTest() {
        const k = testPlatforms()[0];
        const nick = T('Donante frecuente');
        initAudioContext();
        if (window.closeTestMenu) window.closeTestMenu();
        [1, 2, 3].forEach(i => setTimeout(() => addDonation({ platform: k, nick, amount: testNormalAmount(k), currency: testCurrency(k), message: T('Donación de prueba') + ` ${i}/3`, isTest: true }), (i - 1) * 1500));
    }

    // Suma lo que falta para completar la meta (es una prueba: al leerla o borrarla, la meta vuelve a como estaba)
    function sendGoalTest() {
        const g = goalState();
        if (!g.enabled) { showToast('Primero activá la meta y poné un objetivo (en Meta)', 'info'); return; }
        const rest = Math.ceil(g.target - g.current);
        if (rest <= 0) { showToast('La meta ya está completa', 'info'); return; }
        const k = testPlatforms().find(x => x === 'ceneka' || x === 'youtube') || 'ceneka';
        initAudioContext();
        if (window.closeTestMenu) window.closeTestMenu();
        addDonation({ platform: k, nick: T('Donante de prueba'), amount: rest, currency: 'ARS', message: T('¡Completando la meta de prueba!'), isTest: true });
    }

    // ==========================================================================
    // CONFIGURACIÓN (modal por secciones)
    // ==========================================================================
    function $(id) { return document.getElementById(id); }

    function populateVoices(selectedName) {
        const select = $('cfg-voice');
        if (!select || (!HAS_WEB_TTS && !LOCAL_VOICES.length)) return;
        const voices = HAS_WEB_TTS ? window.speechSynthesis.getVoices() : [];
        const spanish = rankSpanishVoices(voices);
        const others = voices.filter(v => !spanish.includes(v));
        const opt = v => `<option value="${escapeHTML(v.name)}">${escapeHTML(v.name)} (${escapeHTML(v.lang)})</option>`;
        const auto = spanish[0];
        const autoLabel = LOCAL_VOICES.length && !TAURI ? LOCAL_VOICES[0].label : (auto ? auto.name : '');
        const localOpts = LOCAL_VOICES.map(v => `<option value="local:${escapeHTML(v.id)}">${escapeHTML(v.label)}</option>`).join('');
        select.innerHTML = `<option value="">Automática${autoLabel ? ' — ' + escapeHTML(autoLabel) : ' (primera voz en español)'}</option>` +
            (localOpts ? `<optgroup label="Voces incluidas (sin internet)">${localOpts}</optgroup>` : '') +
            (spanish.length ? `<optgroup label="${LOCAL_VOICES.length ? 'Voces de Windows' : 'Español'}">${spanish.map(opt).join('')}</optgroup>` : '') +
            (others.length ? `<optgroup label="Otros idiomas">${others.map(opt).join('')}</optgroup>` : '');
        select.value = selectedName || '';
        if (select.value !== (selectedName || '')) select.value = '';
    }

    function updateVoiceSliderLabels() {
        $('lbl-voice-rate').textContent = parseFloat($('cfg-voice-rate').value).toFixed(1) + 'x';
        const p = parseFloat($('cfg-voice-pitch').value);
        $('lbl-voice-pitch').textContent = p < 0.95 ? 'Más grave' : (p > 1.05 ? 'Más agudo' : 'Normal');
        $('lbl-voice-volume').textContent = $('cfg-voice-volume').value + '%';
    }

    function updateGoalFieldsState() {
        const on = $('cfg-goal-enabled').checked;
        $('goal-fields').classList.toggle('disabled', !on);
        if ($('goal-off-note')) $('goal-off-note').classList.toggle('hidden', on);
        const g = summarize(goalDonations());
        const start = new Date(state.settings.goalStart || Date.now());
        $('goal-progress-text').textContent = `${formatSummary(g)} desde el ${start.toLocaleDateString('es-AR')} ${start.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}`;
    }

    // --- Conexiones en el formulario de configuración ---
    var seDraft = [];

    function renderPlatformToggles() {
        const wrap = $('platform-toggles');
        if (!wrap) return; // (ya no se usa: las columnas se eligen en la vista dividida)
        wrap.innerHTML = PLATFORM_KEYS.map(k => `
            <label class="platform-toggle ${k}">
                <input type="checkbox" id="cfg-platform-${k}" ${state.settings.platforms[k] ? 'checked' : ''}>
                <i class="${PLATFORMS[k].icon}"></i> ${PLATFORMS[k].label}
            </label>`).join('');
    }

    function renderSEList() {
        const wrap = $('se-list');
        if (!wrap) return;
        if (!seDraft.length) {
            wrap.innerHTML = '<p class="pane-note se-empty">Todavía no agregaste ningún canal de StreamElements.</p>';
            return;
        }
        wrap.innerHTML = seDraft.map((ch, i) => {
            const conn = seConns.find(c => c.index === i && c.token === String(ch.token || '').trim());
            const st = conn ? conn.status : 'idle';
            const txt = conn ? conn.text : (String(ch.token || '').trim() ? 'Se conecta al guardar' : 'Sin token');
            const det = ch.detected || guessPlatformFromLabel(ch.label);
            const autoTxt = det ? 'Automática (' + PLATFORMS[det].label + ')' : 'Automática (se detecta al conectar)';
            const pv = ch.platform || 'auto';
            const opt = (v, t) => `<option value="${v}" ${pv === v ? 'selected' : ''}>${t}</option>`;
            return `
            <div class="se-row">
                <div class="se-row-top">
                    <input type="text" class="se-label" id="cfg-se-label-${i}" data-i="${i}" maxlength="40" placeholder="Nombre (ej: YouTube, Kick)" value="${escapeHTML(ch.label || '')}">
                    <span class="sl-status ${st}" id="se-status-${i}" data-token="${escapeHTML(String(ch.token || '').trim())}"><i class="fa-solid fa-circle"></i> <span>${escapeHTML(txt)}</span></span>
                    <button type="button" class="btn btn-outline-danger btn-sm" data-se-remove="${i}" title="Quitar este canal"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div class="se-platform-row">
                    <label for="cfg-se-platform-${i}">Plataforma del canal</label>
                    <select class="se-platform" id="cfg-se-platform-${i}" data-i="${i}">
                        ${opt('auto', autoTxt)}${opt('youtube', 'YouTube')}${opt('twitch', 'Twitch')}${opt('kick', 'Kick')}${opt('none', 'Solo Ceneka')}
                    </select>
                </div>
                <div class="input-with-btn">
                    <input type="password" class="se-token" id="cfg-se-token-${i}" data-i="${i}" placeholder="Pegá acá el JWT Token del canal" autocomplete="off" spellcheck="false" value="${escapeHTML(ch.token || '')}">
                    <button type="button" class="btn btn-outline" data-se-eye="${i}" title="Mostrar/ocultar token"><i class="fa-solid fa-eye"></i></button>
                </div>
            </div>`;
        }).join('');
    }

    function syncSEDraftFromInputs() {
        seDraft = seDraft.map((ch, i) => ({
            label: ($('cfg-se-label-' + i) ? $('cfg-se-label-' + i).value : ch.label || '').trim(),
            token: ($('cfg-se-token-' + i) ? $('cfg-se-token-' + i).value : ch.token || '').trim(),
            platform: $('cfg-se-platform-' + i) ? $('cfg-se-platform-' + i).value : (ch.platform || 'auto'),
            detected: ch.detected || ''
        }));
    }

    function initConnectionsForm() {
        $('btn-add-se').addEventListener('click', () => {
            syncSEDraftFromInputs();
            if (seDraft.length >= 6) { showToast('Máximo 6 canales', 'info'); return; }
            seDraft.push({ label: '', token: '' });
            renderSEList();
            setSettingsDirty(true);
            const last = $('cfg-se-label-' + (seDraft.length - 1));
            if (last) last.focus();
        });
        $('se-list').addEventListener('click', (e) => {
            const rm = e.target.closest('[data-se-remove]');
            if (rm) {
                syncSEDraftFromInputs();
                seDraft.splice(parseInt(rm.dataset.seRemove), 1);
                renderSEList();
                setSettingsDirty(true);
                return;
            }
            const eye = e.target.closest('[data-se-eye]');
            if (eye) {
                const input = $('cfg-se-token-' + eye.dataset.seEye);
                input.type = input.type === 'password' ? 'text' : 'password';
                eye.innerHTML = input.type === 'password' ? '<i class="fa-solid fa-eye"></i>' : '<i class="fa-solid fa-eye-slash"></i>';
            }
        });
    }

    function fillSettingsForm() {
        const st = state.settings;
        setSettingsDirty(false);
        renderPlatformToggles();
        seDraft = (st.seChannels || []).map(c => ({ label: c.label || '', token: c.token || '', platform: c.platform || 'auto', detected: c.detected || '' }));
        renderSEList();
        $('cfg-kick-usd').value = st.kickUsd ?? 0.01;
        themeDraft = st.theme || 'oscuro';
        $('cfg-custom-accent').value = st.customAccent || '#00E676';
        $('cfg-custom-text-auto').checked = !/^#[0-9a-fA-F]{6}$/.test(st.customText || '');
        $('cfg-custom-text').value = /^#[0-9a-fA-F]{6}$/.test(st.customText || '') ? st.customText : '#F3F4F6';
        $('cfg-custom-text').disabled = $('cfg-custom-text-auto').checked;
        $('lbl-custom-accent').textContent = $('cfg-custom-accent').value.toUpperCase();
        $('custom-accent-row').classList.toggle('hidden', themeDraft !== 'custom');
        renderThemePicker(themeDraft);
        $('cfg-panel-text').value = clampNum(st.panelTextScale, 0.7, 2.5, 1);
        $('cfg-obs-text').value = clampNum(st.obsTextScale, 0.7, 2.5, 1);
        $('cfg-obs-amount').value = clampNum(st.obsAmountScale, 0.5, 1.6, 0.8);
        $('cfg-panel-head').value = clampNum(st.panelHeadScale, 0.6, 1.4, 0.85);
        $('cfg-obs-head').value = clampNum(st.obsHeadScale, 0.5, 1.4, 0.75);
        updateTextScaleLabels();
        fillLookForm();
        renderSyncForm();
        $('cfg-sl-token').value = st.slToken || '';
        // Streamlabs queda minimizado (StreamElements es el recomendado); se abre solo si ya hay un token cargado
        if ($('sl-details')) $('sl-details').open = !!st.slToken;
        $('cfg-sl-token').type = 'password';
        $('cfg-sound-enabled').checked = state.soundEnabled;
        $('cfg-sound-choice').value = st.soundChoice || 'campana';
        $('cfg-sound-volume').value = clampNum(st.soundVolume, 0, 1, 0.8);
        $('sound-file-name').textContent = st.soundFileName || 'Sin archivo';
        $('sound-file-name').dataset.file = st.soundFileName || '';
        $('sound-file-name').dataset.ver = st.soundFileVer || 0;
        $('cfg-sound-maxsecs').value = String(st.soundMaxSecs ?? 3);
        $('cfg-fx-enabled').checked = !!st.fxEnabled;
        $('cfg-fx-min').value = st.fxMin || '';
        stylesDraft = cleanStyles(st.styles).map(x => JSON.parse(JSON.stringify(x)));
        fillStyleSelect($('cfg-fx-style'), st.fxStyle || '');
        fillStyleSelect($('cfg-feat-style'), st.featStyle || '');
        renderStyleChips();
        fillFeatForm(st);
        $('cfg-fx-panel').checked = st.fxPanel !== false;
        $('cfg-fx-obs').checked = st.fxObs !== false;
        $('cfg-obs-pstyle').value = st.obsPlatformStyle || 'tag';
        $('cfg-obsws-enabled').checked = !!st.obsWsEnabled;
        $('cfg-obs-textshadow').checked = st.obsTextShadow !== false;
        $('cfg-obs-accum').value = ['session', 'today', '30'].includes(st.obsAccum) ? st.obsAccum : 'off';
        { const ca = Number(st.obsCardAlpha); const auto = !(ca >= 0 && ca <= 100);
          $('cfg-obs-card-auto').checked = auto; $('cfg-obs-card-alpha').value = auto ? 90 : ca;
          segSet('obs-smoke-seg', String([0, 1, 2, 3].includes(st.obsSmoke) ? st.obsSmoke : 2), ['0', '1', '2', '3'], '2');
          $('lbl-obs-card-alpha').textContent = auto ? 'Auto' : ca + '%'; }
        renderDesignPicker();
        renderPanelDesignSelect(st.panelDesign || 'tarjeta');
        $('cfg-panel-fx').checked = !!st.panelFx;
        fillPanelCardForm();
        setTimeout(() => setDzSide(dzSide), 0);
        setTimeout(refreshDesignPreview, 200);
        $('obsws-box').classList.toggle('hidden', !st.obsWsEnabled);
        $('cfg-obsws-port').value = st.obsWsPort || 4455;
        $('cfg-obsws-pw').value = st.obsWsPassword || '';
        $('cfg-panel-pstyle').value = st.panelPlatformStyle || 'tag';
        { const lay = cleanObsLayout(st.obsLayout); Object.keys(LAYOUT_FIELDS).forEach(k => { $(LAYOUT_FIELDS[k]).value = lay[k]; }); }
        $('cfg-amt-enabled').checked = !!st.amtColorsEnabled;
        $('cfg-amt-panel').checked = st.amtColorsPanel !== false;
        $('cfg-amt-obs').checked = st.amtColorsObs !== false;
        amtDraft = cleanAmtColors(st.amtColors).map(r => ({ ...r }));
        renderAmtForm();
        $('cfg-ranks-enabled').checked = !!st.ranksEnabled;
        $('cfg-ranks-days').value = st.ranksDays || 30;
        $('cfg-ranks-name').checked = st.ranksShowName !== false;
        $('cfg-ranks-panel').checked = st.ranksPanel !== false;
        $('cfg-ranks-obs').checked = st.ranksObs !== false;
        // Se ordenan una sola vez al abrir (primero los "a mano", después por monto); mientras editás no se mueven
        ranksDraft = cleanRanks(st.ranks).map(r => ({ ...r }))
            .sort((a, b) => (a.mode === 'manual' ? 0 : 1) - (b.mode === 'manual' ? 0 : 1) || a.min - b.min);
        renderRanksForm();
        updateHighlightForm();
        updateAmtVisibility();
        $('cfg-big-sound-enabled').checked = !!st.bigSoundEnabled;
        $('cfg-big-sound-min').value = st.bigSoundMin || '';
        $('cfg-big-sound-choice').value = st.bigSoundChoice || 'fanfarria';
        $('cfg-big-sound-volume').value = clampNum(st.bigSoundVolume, 0, 1, 0.9);
        $('cfg-big-sound-maxsecs').value = String(st.bigSoundMaxSecs ?? 6);
        $('big-sound-file-name').textContent = st.bigSoundFileName || 'Sin archivo';
        $('big-sound-file-name').dataset.file = st.bigSoundFileName || '';
        $('big-sound-file-name').dataset.ver = st.bigSoundFileVer || 0;
        updateSoundForm();
        $('cfg-tts-enabled').checked = state.ttsEnabled;
        $('cfg-donation-toasts').checked = st.donationToasts !== false;
        populateVoices(st.voiceName);
        $('cfg-min-tts').value = st.minTts || '';
        $('cfg-toggle-amounts').checked = state.showAmounts;
        $('cfg-min-display-amount').value = st.minDisplayAmount || '';
        $('cfg-min-obs-amount').value = st.obsMinAmount || '';
        $('cfg-usd-rate').value = st.usdRate || '';
        {
            const cs = $('cfg-fx-country');
            if (!cs.options.length) cs.innerHTML = FX_COUNTRIES.map(c => `<option value="${c[0]}">${escapeHTML(c[1])} (${c[2]})</option>`).join('');
            cs.value = fxCountry();
            $('cfg-fx-mode').value = st.fxMode === 'manual' ? 'manual' : 'auto';
            $('cfg-fx-ar').value = AR_TYPES.includes(st.fxArType) ? st.fxArType : 'oficial';
            fxRows(); updateFxStatus();
        }
        $('cfg-obs-hide-message').checked = !!st.obsHideMessage;
        $('cfg-obs-filter-bar').checked = st.obsFilterBar !== false;
        $('cfg-show-top-donor').checked = st.showTopDonor === true;
        $('cfg-links-panel').checked = st.linksInPanel !== false;
        $('cfg-links-full').checked = !!st.panelLinkFull;
        $('cfg-obs-links').value = st.obsLinkMode || 'hide';
        $('cfg-strip-tracking').checked = st.stripTracking !== false;
        $('cfg-recover-missed').checked = st.recoverMissed !== false;
        $('cfg-language').value = window.SD_LANG === 'en' ? 'en' : 'es';
        $('cfg-hotkeys').checked = !!st.hotkeys;
        $('cfg-global-hotkeys').checked = !!st.globalHotkeys;
        $('cfg-obs-delay-on').checked = !!st.obsDelayOn;
        $('cfg-obs-delay').value = String([3, 5, 10, 15, 20, 30].includes(Number(st.obsDelay)) ? Number(st.obsDelay) : 5);
        $('row-obs-delay').classList.toggle('hidden', !st.obsDelayOn);
        $('cfg-lite').checked = !!st.lite;
        setExitChoice(st.obsExit || 'fade');
        segSet('ack-seg', ['design', 'platform', 'white', 'off'].includes(st.obsAck) ? st.obsAck : 'off', ['design', 'platform', 'white', 'off'], 'off');
        $('cfg-obs-showbtn').checked = st.obsShowBtn === true;
        $('cfg-obs-winbtn').checked = st.obsWinBtn === true;
        $('cfg-read-mode').checked = st.readMode === true;
        $('cfg-obs-cursor').checked = st.obsCursor === true;
        $('cfg-hl-dim').checked = st.obsHlDim !== false;
        segSet('hl-blur-seg', String([0, 1, 2, 3].includes(st.obsHlBlur) ? st.obsHlBlur : 0), ['0', '1', '2', '3'], '0');
        segSet('hl-grow-seg', String([0, 8, 14, 20].includes(st.obsHlGrow) ? st.obsHlGrow : 0), ['0', '8', '14', '20'], '0');
        load29Form(st);
        segSet('stats-mode-seg', st.statsMode, ['normal', 'compact', 'hidden'], 'normal');
        $('cfg-stats-size').value = Math.min(150, Math.max(70, Number(st.statsSize) || 100));
        $('lbl-stats-size').textContent = $('cfg-stats-size').value + '%';
        $('row-stats-size').classList.toggle('hidden', $('stats-mode-seg').dataset.v === 'hidden');
        $('cfg-close-tray').checked = !!st.closeToTray;
        if (TAURI) { TAURI.autostart.isEnabled().then(on => { $('cfg-autostart').checked = !!on; }).catch(() => {}); refreshVoz(); }
        $('cfg-banned-words').value = st.bannedWords || '';
        $('cfg-censor-obs').checked = st.censorObs !== false;
        $('cfg-censor-tts').checked = st.censorTts !== false;
        $('cfg-censor-panel').checked = !!st.censorPanel;
        $('cfg-blocked-users').value = st.blockedUsers || '';
        renderBlockedList();
        $('cfg-censor-test').value = '';
        $('cfg-censor-result').innerHTML = '&nbsp;';
        $('cfg-tts-links').value = st.ttsLinkMode || 'domain';
        $('cfg-voice-rate').value = clampNum(st.voiceRate, 0.5, 2, 1);
        $('cfg-voice-pitch').value = clampNum(st.voicePitch, 0.5, 1.5, 1);
        $('cfg-voice-volume').value = Math.round(clampNum(st.voiceVolume, 0, 1, 1) * 100);
        updateVoiceSliderLabels();
        $('cfg-obs-duration').value = st.obsDuration || 0;
        $('cfg-goal-enabled').checked = !!st.goalEnabled;
        $('cfg-goal-title').value = st.goalTitle || '';
        $('cfg-goal-target').value = st.goalTarget || '';
        $('cfg-goal-obs').checked = st.goalShowInObs !== false;
        $('cfg-goal-reset-session').checked = !!st.goalResetOnSession;
        $('cfg-auto-save-db').checked = st.autoSaveDb !== false;
        $('cfg-sim-speed').value = st.simSpeed || 10;
        document.querySelectorAll('#sim-plat-chips input').forEach(i => { i.checked = (st.simPlatforms || []).includes(i.value); });
        $('cfg-sim-links').checked = st.simLinks !== false;
        segSet('sim-big-seg', st.simBig, ['few', 'normal', 'many'], 'normal');
        if (els.cfgToggleSim) els.cfgToggleSim.checked = state.isSimulating;
        updateTestCount();
        updateGoalFieldsState();
    }

    // Pestañas internas (Filtros: Montos / Palabras / Bloqueados)
    function switchSubTab(group, sub) {
        const bar = document.querySelector(`.sub-tabs[data-subtabs="${group}"]`);
        if (!bar) return;
        const pane = bar.closest('.settings-pane');
        bar.querySelectorAll('.sub-tab').forEach(b => b.classList.toggle('active', b.dataset.sub === sub));
        pane.querySelectorAll('.sub-pane').forEach(p => p.classList.toggle('hidden', p.dataset.sub !== sub));
    }
    document.querySelectorAll('.sub-tabs').forEach(bar => bar.addEventListener('click', (e) => {
        const b = e.target.closest('[data-sub]');
        if (b) switchSubTab(bar.dataset.subtabs, b.dataset.sub);
    }));
    function switchSettingsPane(name) {
        // Secciones que ahora viven adentro de otras
        if (name === 'montos') { switchSubTab('filtros', 'montos'); name = 'filtros'; }
        else if (name === 'destacar') { name = 'diseno'; setTimeout(() => setDzSide('destacar'), 0); }
        document.querySelectorAll('#settings-nav .settings-tab[data-pane]').forEach(b => b.classList.toggle('active', b.dataset.pane === name));
        document.querySelectorAll('.settings-pane').forEach(p => p.classList.toggle('active', p.dataset.pane === name));
        // Cada sección arranca desde arriba, y se recuerda para la próxima vez que abras Configuración
        const sc = document.querySelector('.settings-panes'); if (sc) sc.scrollTop = 0;
        try { localStorage.setItem('sd_last_pane', name); } catch (e) {}
        groupSettingRows();
    }

    // Opciones seguidas del mismo tema quedan juntas en una sola caja (con una línea fina entre ellas);
    // las que tienen algo en el medio (una nota, un selector) o un título de grupo quedan separadas
    var grpObserver = null;
    function groupSettingRows() {
        const pane = document.querySelector('.settings-pane.active');
        if (!pane) return;
        const visible = el => el.getClientRects().length > 0;
        // Primero se calcula todo y después se cambia solo lo distinto: si se sacaran y volvieran a poner las
        // clases, la página se movería sola (el scroll se "acomoda" a la altura intermedia)
        const want = new Map();
        const parents = new Set();
        pane.querySelectorAll('.setting-row').forEach(r => parents.add(r.parentElement));
        parents.forEach(par => {
            if (!visible(par)) return;
            const gap = parseFloat(getComputedStyle(par).rowGap) || 0;
            let run = [];
            const flush = () => {
                if (run.length > 1) run.forEach((r, i) => want.set(r, { cls: i === 0 ? 'grp-top' : i === run.length - 1 ? 'grp-bot' : 'grp-mid', gap: gap + 'px' }));
                run = [];
            };
            Array.from(par.children).forEach(ch => {
                if (!visible(ch)) return;               // lo oculto no corta el grupo
                if (ch.classList.contains('setting-row')) run.push(ch); else flush();
            });
            flush();
        });
        const emptyWant = new Map();
        pane.querySelectorAll(':scope > .pane-subtitle, .dz-side > .pane-subtitle').forEach(t => {
            let n = t.nextElementSibling, any = false;
            while (n && !n.classList.contains('pane-subtitle')) { if (visible(n)) { any = true; break; } n = n.nextElementSibling; }
            emptyWant.set(t, !any);
        });
        // Aplicar solo las diferencias
        const GRP = ['grp-top', 'grp-mid', 'grp-bot'];
        document.querySelectorAll('.setting-row.grp-top, .setting-row.grp-mid, .setting-row.grp-bot').forEach(r => { if (!want.has(r)) r.classList.remove(...GRP); });
        want.forEach((w, r) => {
            GRP.forEach(c => { if (c !== w.cls && r.classList.contains(c)) r.classList.remove(c); });
            if (!r.classList.contains(w.cls)) r.classList.add(w.cls);
            if (r.style.getPropertyValue('--grp-gap') !== w.gap) r.style.setProperty('--grp-gap', w.gap);
        });
        pane.querySelectorAll('.pane-subtitle.grp-empty').forEach(t => { if (!emptyWant.get(t)) t.classList.remove('grp-empty'); });
        emptyWant.forEach((e, t) => { if (e !== t.classList.contains('grp-empty')) t.classList.toggle('grp-empty', e); });
        if (grpObserver) grpObserver.takeRecords();     // los cambios de recién no cuentan como "algo cambió"
    }
    (function watchSettingRows() {
        const sc = document.querySelector('.settings-panes');
        if (!sc || !window.MutationObserver) return;
        let raf = 0;
        grpObserver = new MutationObserver(() => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; groupSettingRows(); }); });
        grpObserver.observe(sc, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'], childList: true });
    })();

    // Donaciones que entran mientras Configuración tapa el panel: se avisan arriba
    let settingsNewCount = 0;
    function noteNewWhileInSettings() {
        if (els.modalSettings.classList.contains('hidden')) return;
        settingsNewCount++;
        $('settings-new-text').textContent = settingsNewCount === 1 ? '1 donación nueva' : settingsNewCount + ' donaciones nuevas';
        $('settings-new').classList.remove('hidden');
    }
    $('settings-new').addEventListener('click', () => $('btn-close-settings').click());
    function openSettings(pane) {
        settingsNewCount = 0;
        $('settings-new').classList.add('hidden');
        fillSettingsForm();
        // Sin una sección pedida, vuelve a la última que usaste y al mismo lugar (la primera vez, Conexión)
        let target = pane, scroll = 0;
        if (!target) { try { target = localStorage.getItem('sd_last_pane'); scroll = parseInt(localStorage.getItem('sd_last_scroll'), 10) || 0; } catch (e) {} }
        if (!target || !document.querySelector('.settings-pane[data-pane="' + target + '"]')) { target = 'conexion'; scroll = 0; }
        switchSettingsPane(target);
        els.modalSettings.classList.remove('hidden');
        try { updateConnAttention(); applyExpertMode(); renderQuickStyles(); } catch (e) {}
        try { syncAlphaQuick(); bgAlphaInputUi(); } catch (e) {}
        groupSettingRows();
        updateCloseGuard();
        if (scroll > 0) {
            const sc = document.querySelector('.settings-panes');
            const same = () => { const a = document.querySelector('#settings-nav .settings-tab.active'); return a && a.dataset.pane === target; };
            // dos veces: la vista previa del diseño termina de cargar un poco después y cambia la altura
            requestAnimationFrame(() => { if (same()) sc.scrollTop = scroll; });
            setTimeout(() => { if (same() && sc.scrollTop < scroll - 2) sc.scrollTop = scroll; }, 350);
        }
    }

    let settingsDirty = false;
    function setSettingsDirty(v) {
        settingsDirty = v;
        const note = document.getElementById('settings-dirty');
        if (note) note.classList.toggle('hidden', !v);
        els.btnSaveSettings.classList.toggle('pulse', v);
    }

    // Cerrar preguntando si hay cambios sin guardar
    async function requestCloseSettings() {
        if (settingsDirty && !await askConfirm('Tenés cambios sin guardar.\n\n¿Salir sin guardarlos?', { ok: 'Salir sin guardar', cancel: 'Seguir editando', danger: true })) return;
        closeSettings();
    }

    function closeSettings() {
        setTimeout(updateCloseGuard, 0);
        const undo = restoreMediaDraft(); // (después de "Guardar" queda vacío: no se deshace nada)
        if (undo) undo.then(() => { try { applyTheme(); applyPanelCard(); sendObsStyle(); } catch (e) {} });
        try { const sc = document.querySelector('.settings-panes'); if (sc) localStorage.setItem('sd_last_scroll', String(Math.round(sc.scrollTop))); } catch (e) {}
        setSettingsDirty(false);
        lookDraft = null;
        obsLayoutDraft = null;
        obsPStyleDraft = null;
        obsDesignDraft = null;
        cardAlphaDraft = null;
        applyPanelDesign(state.settings.panelDesign);
        applyPanelCard();
        applyPanelPStyle(state.settings.panelPlatformStyle);
        applyTheme();      // si había una vista previa sin guardar, vuelve a lo guardado
        applyLook();
        applyTextScales();
        applyStatsLook(); updateStats();
        els.modalSettings.classList.add('hidden');
    }

    // Si cambian las opciones de links o de mensajes en OBS, se actualizan las alertas que ya están en pantalla
    // ---- Formulario de la fuente "Destacadas" ----
    let featUsersDraft = [], featMailsDraft = [];
    function renderFeatUsers() {
        const w = $('feat-users'); if (!w) return;
        const chips = featUsersDraft.map((n, i) => `<span class="feat-user"><i class="fa-solid fa-star"></i> ${escapeHTML(n)}<button type="button" data-feat-del="${i}" title="Quitar" aria-label="Quitar"><i class="fa-solid fa-xmark"></i></button></span>`)
            .concat(featMailsDraft.map((x, i) => `<span class="feat-user" title="Se reconoce por el mail con el que paga (el mail no se guarda)"><i class="fa-solid fa-star"></i> ${escapeHTML(x.n || 'Ceneka')} <em class="feat-by">Ceneka · por mail</em><button type="button" data-feat-mdel="${i}" title="Quitar" aria-label="Quitar"><i class="fa-solid fa-xmark"></i></button></span>`));
        w.innerHTML = chips.length ? chips.join('') : '<span class="pane-note">Nadie todavía.</span>';
    }
    function fillFeatForm(st) {
        $('cfg-feat-on').checked = !!st.featOn;
        $('cfg-feat-min').value = st.featMin || '';
        const ds = $('cfg-feat-design');
        ds.innerHTML = '<option value="same">Igual que la fuente de siempre</option>' + dzItems('').map(d => `<option value="${d.k}">${escapeHTML(d.label)}</option>`).join('');
        ds.value = st.featDesign === 'same' || isDesignKey(st.featDesign) ? st.featDesign : 'same';
        $('cfg-feat-clear').checked = st.featClear !== false;
        segSet('feat-smoke-seg', String([0, 1, 2, 3].includes(st.featSmoke) ? st.featSmoke : 2), ['0', '1', '2', '3'], '2');
        $('feat-smoke-row').classList.toggle('fx-dim', st.featClear === false);
        featUsersDraft = (st.featUsers || []).slice();
        featMailsDraft = (st.featMails || []).map(x => ({ ...x }));
        renderFeatUsers();
        $('feat-box').classList.toggle('feat-off', !st.featOn);
    }
    (function initFeatForm() {
        const inp = $('feat-user-input');
        const add = () => {
            const n = String(inp.value || '').trim().slice(0, 80);
            if (!n) return;
            if (!featUsersDraft.some(x => nickKey(x) === nickKey(n))) featUsersDraft.push(n);
            inp.value = ''; renderFeatUsers(); inp.dispatchEvent(new Event('change', { bubbles: true }));
        };
        $('btn-feat-user-add').addEventListener('click', add);
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
        $('feat-users').addEventListener('click', e => {
            const m = e.target.closest('[data-feat-mdel]');
            if (m) { featMailsDraft.splice(parseInt(m.dataset.featMdel), 1); renderFeatUsers(); $('feat-users').dispatchEvent(new Event('change', { bubbles: true })); return; }
            const b = e.target.closest('[data-feat-del]'); if (!b) return;
            featUsersDraft.splice(parseInt(b.dataset.featDel), 1); renderFeatUsers();
            $('feat-users').dispatchEvent(new Event('change', { bubbles: true }));
        });
        $('cfg-feat-on').addEventListener('change', () => $('feat-box').classList.toggle('feat-off', !$('cfg-feat-on').checked));
        $('cfg-feat-clear').addEventListener('change', () => $('feat-smoke-row').classList.toggle('fx-dim', !$('cfg-feat-clear').checked));
    })();
    // Desde el menú del nombre: agrega o quita a alguien de Destacadas (se guarda en el momento)
    function toggleFeatUser(nick, item) {
        const st = state.settings, k = nickKey(nick);
        if (item && item.mailH) {
            const hasM = (st.featMails || []).some(x => x.h === item.mailH);
            st.featMails = hasM ? st.featMails.filter(x => x.h !== item.mailH) : (st.featMails || []).concat([{ h: item.mailH, n: String(nick).slice(0, 80) }]);
            persistSettings(); obsWsSyncAll();
            showToast(hasM ? `${escapeHTML(nick)} ya no va siempre a Destacadas` : `${escapeHTML(nick)} va a salir siempre en Destacadas`, 'success');
            return;
        }
        const has = (st.featUsers || []).some(n => nickKey(n) === k);
        st.featUsers = has ? st.featUsers.filter(n => nickKey(n) !== k) : (st.featUsers || []).concat([String(nick).slice(0, 80)]);
        persistSettings();
        obsWsSyncAll();
        showToast(has ? `${escapeHTML(nick)} ya no va siempre a Destacadas` : `${escapeHTML(nick)} va a salir siempre en Destacadas`, 'success');
    }

    function refreshOverlayMessages() {
        const items = state.donations
            .filter(d => !d.isRead)
            .map(d => { const pl = overlayPayload(d); return { id: d.id, nick: pl.nick, message: pl.message, rank: pl.rank, sty: pl.sty || {}, featSty: pl.featSty || pl.sty || {}, obsHideMessage: !!state.settings.obsHideMessage }; });
        const payload = { ts: Date.now(), items };
        obsWsSend({ type: 'UPDATE_ALERTS', data: payload });
        try { localStorage.setItem('obs_alerts_update', JSON.stringify(payload)); } catch (e) {}
        overlayPost({ type: 'UPDATE_ALERTS', data: payload });
    }

    function saveSettings() {
        const st = state.settings;
        if ($('cfg-goal-enabled').checked && !(parseFloat($('cfg-goal-target').value) > 0)) {
            switchSettingsPane('meta');
            $('cfg-goal-target').focus();
            showToast('Poné un objetivo en pesos para la meta', 'info');
            return;
        }
        const seBefore = JSON.stringify(st.seChannels || []);
        syncSEDraftFromInputs();
        const oldDetected = {};
        JSON.parse(seBefore).forEach(c => { if (c.token && c.detected) oldDetected[c.token] = c.detected; });
        st.seChannels = seDraft.filter(c => c.token).map((c, i) => ({
            label: c.label || `Canal ${i + 1}`, token: c.token,
            platform: c.platform || 'auto',
            detected: oldDetected[c.token] || ''
        }));
        st.kickUsd = Math.max(0, parseFloat($('cfg-kick-usd').value) || 0);
        st.theme = THEMES[themeDraft] ? themeDraft : 'oscuro';
        st.customAccent = $('cfg-custom-accent').value || '#00E676';
        st.customText = customTextValue();
        st.panelTextScale = clampNum($('cfg-panel-text').value, 0.7, 2.5, 1);
        st.obsTextScale = clampNum($('cfg-obs-text').value, 0.7, 2.5, 1);
        st.obsAmountScale = clampNum($('cfg-obs-amount').value, 0.5, 1.6, 0.8);
        st.panelHeadScale = clampNum($('cfg-panel-head').value, 0.6, 1.4, 0.85);
        st.obsHeadScale = clampNum($('cfg-obs-head').value, 0.5, 1.4, 0.75);
        Object.assign(st, readLookForm());
        lookDraft = null;
        const obsBefore = JSON.stringify([st.obsLinkMode, st.obsHideMessage, st.stripTracking, st.bannedWords, st.censorObs]);
        const langBefore = window.SD_LANG || 'es';
        st.language = $('cfg-language').value === 'en' ? 'en' : 'es';
        st.hotkeys = $('cfg-hotkeys').checked;
        st.globalHotkeys = $('cfg-global-hotkeys').checked;
        st.obsDelayOn = $('cfg-obs-delay-on').checked;
        st.obsDelay = parseInt($('cfg-obs-delay').value, 10) || 5;
        st.lite = $('cfg-lite').checked;
        st.obsExit = EXIT_TYPES.includes($('exit-seg').dataset.v) ? $('exit-seg').dataset.v : 'fade';
        st.obsAck = ['design', 'platform', 'white', 'off'].includes($('ack-seg').dataset.v) ? $('ack-seg').dataset.v : 'off';
        st.obsShowBtn = $('cfg-obs-showbtn').checked;
        st.obsWinBtn = $('cfg-obs-winbtn').checked; paintObsWinBtn();
        st.readMode = $('cfg-read-mode').checked; paintActbar();
        st.obsCursor = $('cfg-obs-cursor').checked;
        if (!st.obsCursor) { const c0 = { type: 'CURSOR', hide: true }; obsWsSend(c0); if (state.overlayWindow && !state.overlayWindow.closed) try { state.overlayWindow.postMessage(c0, '*'); } catch (e) {} }
        if (!st.readMode) { state.obsFocusId = null; const m0 = { type: 'FOCUS_ALERT', id: null }; obsWsSend(m0); overlayPost(m0); }
        st.obsHlDim = $('cfg-hl-dim').checked;
        st.obsHlBlur = Math.max(0, Math.min(3, parseInt($('hl-blur-seg').dataset.v) || 0));
        st.obsHlGrow = [0, 8, 14, 20].includes(parseInt($('hl-grow-seg').dataset.v)) ? parseInt($('hl-grow-seg').dataset.v) : 0;
        save29Form(st);
        st.statsMode = $('stats-mode-seg').dataset.v || 'normal'; st.statsSize = Number($('cfg-stats-size').value) || 100;
        applyStatsLook(); updateStats();
        st.closeToTray = $('cfg-close-tray').checked;
        applyTauriSettings();
        document.documentElement.classList.toggle('hotkeys-off', !st.hotkeys);
        st.bannedWords = $('cfg-banned-words').value.slice(0, 20000);
        st.censorObs = $('cfg-censor-obs').checked;
        st.censorTts = $('cfg-censor-tts').checked;
        st.censorPanel = $('cfg-censor-panel').checked;
        st.blockedUsers = $('cfg-blocked-users').value.slice(0, 20000);
        const simSpeedBefore = st.simSpeed;
        const newToken = $('cfg-sl-token').value.trim();
        const tokenChanged = newToken !== (st.slToken || '');
        st.slToken = newToken;

        state.soundEnabled = st.soundEnabled = $('cfg-sound-enabled').checked;
        st.soundChoice = $('cfg-sound-choice').value || 'campana';
        st.soundVolume = clampNum($('cfg-sound-volume').value, 0, 1, 0.8);
        st.soundFileVer = parseInt($('sound-file-name').dataset.ver) || 0;
        st.soundFileName = $('sound-file-name').dataset.file || '';
        st.soundMaxSecs = clampNum($('cfg-sound-maxsecs').value, 0, 10, 3);
        st.fxEnabled = $('cfg-fx-enabled').checked;
        st.fxMin = Math.max(0, parseFloat($('cfg-fx-min').value) || 0);
        st.styles = cleanStyles(stylesDraft);
        st.fxStyle = st.styles.some(x => x.id === $('cfg-fx-style').value) ? $('cfg-fx-style').value : '';
        const featBefore = JSON.stringify([st.featOn, st.featMin, st.featUsers, st.featMails, st.featDesign, st.featClear, st.featSmoke, st.featStyle]);
        st.featOn = $('cfg-feat-on').checked;
        st.featMin = Math.max(0, parseFloat($('cfg-feat-min').value) || 0);
        st.featUsers = featUsersDraft.slice(0, 200);
        st.featMails = featMailsDraft.slice(0, 200);
        st.featDesign = $('cfg-feat-design').value === 'same' || isDesignKey($('cfg-feat-design').value) ? $('cfg-feat-design').value : 'same';
        st.featClear = $('cfg-feat-clear').checked;
        st.featSmoke = Math.max(0, Math.min(3, parseInt($('feat-smoke-seg').dataset.v) || 0));
        st.featStyle = st.styles.some(x => x.id === $('cfg-feat-style').value) ? $('cfg-feat-style').value : '';
        const featChanged = JSON.stringify([st.featOn, st.featMin, st.featUsers, st.featMails, st.featDesign, st.featClear, st.featSmoke, st.featStyle]) !== featBefore;
        st.fxPanel = $('cfg-fx-panel').checked;
        st.fxObs = $('cfg-fx-obs').checked;
        st.obsLayout = readObsLayoutForm();
        st.obsTextShadow = $('cfg-obs-textshadow').checked;
        st.obsDesign = isDesignKey(currentDesign()) ? currentDesign() : 'tarjeta';
        st.obsAccum = $('cfg-obs-accum').value;
        st.panelDesign = $('cfg-panel-design').value || 'tarjeta';
        st.panelFx = $('cfg-panel-fx').checked;
        { const f = panelCardForm(); st.panelCardColor = f.color; st.panelCardText = f.text; st.panelCardAlpha = f.alpha >= 0 && f.alpha <= 100 ? f.alpha : -1; }
        st.obsSmoke = Math.max(0, Math.min(3, parseInt($('obs-smoke-seg').dataset.v) || 0));
        st.obsCardAlpha = $('cfg-obs-card-auto').checked ? -1 : Math.min(100, Math.max(0, parseInt($('cfg-obs-card-alpha').value, 10) || 0));
        cardAlphaDraft = null;
        obsDesignDraft = null;
        const wsBefore = JSON.stringify([st.obsWsEnabled, st.obsWsPort, st.obsWsPassword]);
        st.obsWsEnabled = $('cfg-obsws-enabled').checked;
        st.obsWsPort = Math.min(65535, Math.max(1, parseInt($('cfg-obsws-port').value) || 4455));
        st.obsWsPassword = $('cfg-obsws-pw').value.slice(0, 200);
        if (JSON.stringify([st.obsWsEnabled, st.obsWsPort, st.obsWsPassword]) !== wsBefore) setTimeout(() => { obsWs.authFailed = false; obsWsConnect(); }, 50);
        st.obsPlatformStyle = ['tag', 'color', 'both'].includes($('cfg-obs-pstyle').value) ? $('cfg-obs-pstyle').value : 'tag';
        st.panelPlatformStyle = ['tag', 'color', 'both'].includes($('cfg-panel-pstyle').value) ? $('cfg-panel-pstyle').value : 'tag';
        st.amtColorsEnabled = $('cfg-amt-enabled').checked;
        st.amtColorsPanel = $('cfg-amt-panel').checked;
        st.amtColorsObs = $('cfg-amt-obs').checked;
        syncAmtDraft();
        st.amtColors = cleanAmtColors(amtDraft);
        st.ranksEnabled = $('cfg-ranks-enabled').checked;
        st.ranksDays = Math.min(3650, Math.max(1, parseInt($('cfg-ranks-days').value) || 30));
        st.ranksShowName = $('cfg-ranks-name').checked;
        st.ranksPanel = $('cfg-ranks-panel').checked;
        st.ranksObs = $('cfg-ranks-obs').checked;
        syncRanksDraft();
        st.ranks = cleanRanks(ranksDraft);
        rankCache.key = '';
        setTimeout(refreshOverlayMessages, 50); // los rangos de las alertas que ya están en OBS se actualizan
        st.bigSoundEnabled = $('cfg-big-sound-enabled').checked;
        st.bigSoundMin = Math.max(0, parseFloat($('cfg-big-sound-min').value) || 0);
        st.bigSoundChoice = $('cfg-big-sound-choice').value || 'fanfarria';
        st.bigSoundVolume = clampNum($('cfg-big-sound-volume').value, 0, 1, 0.9);
        st.bigSoundMaxSecs = clampNum($('cfg-big-sound-maxsecs').value, 0, 10, 6);
        st.bigSoundFileVer = parseInt($('big-sound-file-name').dataset.ver) || 0;
        st.bigSoundFileName = $('big-sound-file-name').dataset.file || '';
        state.ttsEnabled = st.ttsEnabled = $('cfg-tts-enabled').checked;
        st.donationToasts = $('cfg-donation-toasts').checked;
        st.voiceName = $('cfg-voice').value || '';
        if (isLocalVoice(st.voiceName)) { localBroken = false; localSlow = 0; }
        st.minTts = Math.max(0, parseFloat($('cfg-min-tts').value) || 0);

        state.showAmounts = st.showAmounts = $('cfg-toggle-amounts').checked;
        st.minDisplayAmount = Math.max(0, parseFloat($('cfg-min-display-amount').value) || 0);
        st.obsMinAmount = Math.max(0, parseFloat($('cfg-min-obs-amount').value) || 0);
        st.usdRate = Math.max(0, parseFloat($('cfg-usd-rate').value) || 0);
        const fxBefore = [fxCountry(), st.fxMode, st.fxArType].join('|');
        st.fxCountry = FX_COUNTRIES.some(c => c[0] === $('cfg-fx-country').value) ? $('cfg-fx-country').value : '';
        st.fxMode = $('cfg-fx-mode').value === 'manual' ? 'manual' : 'auto';
        st.fxArType = AR_TYPES.includes($('cfg-fx-ar').value) ? $('cfg-fx-ar').value : 'oficial';
        if ([fxCountry(), st.fxMode, st.fxArType].join('|') !== fxBefore) setTimeout(() => { applyCurSymbols(); refreshFx(true).then(onRatesChanged); }, 0);
        st.obsHideMessage = $('cfg-obs-hide-message').checked;
        st.obsFilterBar = $('cfg-obs-filter-bar').checked;
        st.showTopDonor = $('cfg-show-top-donor').checked;
        applyTopDonorVisibility();
        st.linksInPanel = $('cfg-links-panel').checked;
        st.panelLinkFull = $('cfg-links-full').checked;
        st.obsLinkMode = $('cfg-obs-links').value;
        st.stripTracking = $('cfg-strip-tracking').checked;
        st.recoverMissed = $('cfg-recover-missed').checked;
        st.ttsLinkMode = $('cfg-tts-links').value;
        st.voiceRate = clampNum($('cfg-voice-rate').value, 0.5, 2, 1);
        st.voicePitch = clampNum($('cfg-voice-pitch').value, 0.5, 1.5, 1);
        st.voiceVolume = clampNum($('cfg-voice-volume').value / 100, 0, 1, 1);
        st.obsDuration = Math.min(600, Math.max(0, parseInt($('cfg-obs-duration').value) || 0));

        st.goalEnabled = $('cfg-goal-enabled').checked;
        st.goalTitle = $('cfg-goal-title').value.trim();
        st.goalTarget = Math.max(0, parseFloat($('cfg-goal-target').value) || 0);
        st.goalShowInObs = $('cfg-goal-obs').checked;
        st.goalResetOnSession = $('cfg-goal-reset-session').checked;

        st.autoSaveDb = $('cfg-auto-save-db').checked;
        st.simSpeed = Math.min(30, Math.max(1, parseFloat($('cfg-sim-speed').value) || 10));
        st.simPlatforms = Array.from(document.querySelectorAll('#sim-plat-chips input:checked')).map(i => i.value);
        st.simLinks = $('cfg-sim-links').checked;
        st.simBig = segVal('sim-big-seg', 'normal');

        if (els.inputMinAmount) els.inputMinAmount.value = st.minDisplayAmount || '';
        const savedOk = persistSettings();
        if (st.autoSaveDb) saveDonationsToStorage();

        const wantSim = !!(els.cfgToggleSim && els.cfgToggleSim.checked);
        if (wantSim && !state.isSimulating) {
            initAudioContext();
            startSimulation();
        } else if (!wantSim && state.isSimulating) {
            stopSimulation(true);
        } else if (wantSim && state.isSimulating && simSpeedBefore !== st.simSpeed) {
            stopSimulation(); startSimulation();
        }
        if (tokenChanged || state.streamlabs.status !== 'connected') connectStreamlabs();
        if (JSON.stringify(st.seChannels) !== seBefore || seConns.some(c => c.status !== 'connected')) connectAllSE();
        lastVisibleKey = '';
        refreshPlatformVisibility();

        syncHeaderToggles();
        updateAudioUnlockBanner();
        forceGoalSync();
        if (JSON.stringify([st.obsLinkMode, st.obsHideMessage, st.stripTracking, st.bannedWords, st.censorObs]) !== obsBefore) { refreshOverlayMessages(); render(); }
        if (featChanged) { sendObsStyle(); obsWsSyncAll(); }
        render();
        mediaDraft = {}; // guardado: las imágenes y sonidos nuevos quedan
        closeSettings();
        if (st.language !== langBefore) { setTimeout(() => location.reload(), 150); return; }
        if (savedOk) showToast('Configuración guardada', 'success');
        else showToast('No se pudo guardar la configuración: el espacio de la app está lleno', 'error');
    }

    // ==========================================================================
    // AVISO DE SONIDO BLOQUEADO
    // ==========================================================================
    function updateAudioUnlockBanner() {
        const banner = $('audio-unlock');
        if (!banner) return;
        const needs = !state.audioUnlocked && (state.soundEnabled || state.ttsEnabled);
        banner.classList.toggle('hidden', !needs);
    }

    function unlockAudio(e) {
        const wasLocked = !state.audioUnlocked;
        state.audioUnlocked = true;
        const banner = $('audio-unlock');
        if (wasLocked && banner && !banner.classList.contains('hidden')) {
            showToast('🔔 Sonidos y notificaciones activos', 'success');
        }
        initAudioContext();
        updateAudioUnlockBanner();
    }

    // ==========================================================================
    // INICIALIZACIÓN DE TODO LO NUEVO
    // ==========================================================================
    function initExtras() {
        // Sonido: cualquier clic o tecla habilita el audio (en el programa de escritorio ya viene habilitado)
        if (DESKTOP_TTS) { state.audioUnlocked = true; try { initAudioContext(); } catch (e) {} }
        // Si Chrome ya permite el sonido sin hacer clic (perfil propio del programa), no hace falta el aviso
        try {
            initAudioContext();
            if (audioCtx && audioCtx.state === 'running') state.audioUnlocked = true;
        } catch (e) {}
        updateAudioUnlockBanner();
        document.addEventListener('pointerdown', unlockAudio, true);
        document.addEventListener('keydown', unlockAudio, true);
        $('audio-unlock').addEventListener('click', () => {
            unlockAudio();
            if (state.soundEnabled) playDonationSound('tier-green');
        });

        // Configuración
        els.btnOpenSettings.addEventListener('click', () => openSettings());
        els.btnCloseSettings.addEventListener('click', requestCloseSettings);
        $('btn-close-settings-x').addEventListener('click', requestCloseSettings);
        $('btn-cancel-settings').addEventListener('click', requestCloseSettings);
        const panes = document.querySelector('.settings-panes');
        ['input', 'change'].forEach(ev => panes.addEventListener(ev, (e) => {
            // Lo del simulador se aplica al toque: no cuenta como "cambios sin guardar"
            if (e.target && e.target.id && e.target.id.startsWith('cfg-') && !/^cfg-(sim-|toggle-sim)/.test(e.target.id)) setSettingsDirty(true);
        }));
        els.btnSaveSettings.addEventListener('click', saveSettings);
        document.querySelectorAll('#settings-nav .settings-tab[data-pane]').forEach(b =>
            b.addEventListener('click', () => switchSettingsPane(b.dataset.pane)));
        $('btn-toggle-token').addEventListener('click', () => {
            const input = $('cfg-sl-token');
            input.type = input.type === 'password' ? 'text' : 'password';
            $('btn-toggle-token').innerHTML = input.type === 'password' ? '<i class="fa-solid fa-eye"></i>' : '<i class="fa-solid fa-eye-slash"></i>';
        });
        $('btn-test-send').addEventListener('click', sendCustomTest);
        $('btn-test-repeat').addEventListener('click', sendRepeatTest);
        $('btn-test-goal').addEventListener('click', sendGoalTest);
        // Opciones de la prueba a medida (no son configuración: no hace falta guardar)
        segSet('test-plat-seg', 'all', ['all', 'ceneka', 'youtube', 'twitch', 'kick'], 'all');
        segSet('test-amount-seg', 'normal', ['normal', 'big', 'custom'], 'normal');
        segSet('test-msg-seg', 'short', ['short', 'long', 'link', 'none'], 'short');
        ['test-plat-seg', 'test-amount-seg', 'test-msg-seg'].forEach(id => $(id).addEventListener('click', (e) => {
            const b = e.target.closest('button[data-v]'); if (!b) return;
            segSet(id, b.dataset.v, Array.from($(id).querySelectorAll('button')).map(x => x.dataset.v), b.dataset.v);
            if (id === 'test-amount-seg') { $('test-amount').classList.toggle('hidden', b.dataset.v !== 'custom'); if (b.dataset.v === 'custom') $('test-amount').focus(); }
        }));
        // El simulador se maneja al toque (no hace falta "Guardar cambios")
        function applySimForm() {
            const st = state.settings;
            st.simSpeed = Math.min(30, Math.max(1, parseFloat($('cfg-sim-speed').value) || 10));
            st.simPlatforms = Array.from(document.querySelectorAll('#sim-plat-chips input:checked')).map(i => i.value);
            st.simLinks = $('cfg-sim-links').checked;
            st.simBig = segVal('sim-big-seg', 'normal');
            persistSettings();
        }
        $('btn-sim-toggle').addEventListener('click', () => {
            applySimForm();
            if (state.isSimulating) stopSimulation(true);
            else { initAudioContext(); startSimulation(); }
        });
        $('cfg-sim-speed').addEventListener('change', () => {
            const before = state.settings.simSpeed; applySimForm();
            $('cfg-sim-speed').value = state.settings.simSpeed;
            if (state.isSimulating && before !== state.settings.simSpeed) { clearInterval(state.simInterval); state.simInterval = setInterval(generateSampleDonation, state.settings.simSpeed * 1000); }
        });
        $('sim-big-seg').addEventListener('click', (e) => {
            const b = e.target.closest('button[data-v]'); if (!b) return;
            segSet('sim-big-seg', b.dataset.v, ['few', 'normal', 'many'], 'normal'); applySimForm();
        });
        document.querySelectorAll('#sim-plat-chips input, #cfg-sim-links').forEach(i => i.addEventListener('change', applySimForm));
        updateSimIndicator();
        $('btn-clear-tests').addEventListener('click', () => {
            const n = clearTestDonations();
            showToast(n ? `Se borraron ${n} donaciones de prueba` : 'No hay donaciones de prueba', 'info');
        });
        document.querySelectorAll('.goto-montos').forEach(b => b.addEventListener('click', () => switchSettingsPane('montos')));
        $('btn-test-voice').addEventListener('click', () => {
            initAudioContext();
            const st = state.settings;
            const prev = { voiceName: st.voiceName, voiceRate: st.voiceRate, voicePitch: st.voicePitch, voiceVolume: st.voiceVolume, ttsLinkMode: st.ttsLinkMode };
            st.voiceName = $('cfg-voice').value || '';
        if (isLocalVoice(st.voiceName)) { localBroken = false; localSlow = 0; }
            st.voiceRate = $('cfg-voice-rate').value;
            st.voicePitch = $('cfg-voice-pitch').value;
            st.voiceVolume = $('cfg-voice-volume').value / 100;
            st.ttsLinkMode = $('cfg-tts-links').value;
            speakDonation({ nick: T('Prueba de voz'), amount: 1500, currency: 'ARS', message: UI_EN ? 'This is how donations will sound. Check out this video: youtube.com/watch?v=abc123' : 'Así se van a escuchar las donaciones. Miren este video: youtube.com/watch?v=abc123' }, true, true);
            Object.assign(st, prev);
        });
        ['cfg-voice-rate', 'cfg-voice-pitch', 'cfg-voice-volume'].forEach(id => $(id).addEventListener('input', updateVoiceSliderLabels));
        $('cfg-goal-enabled').addEventListener('change', updateGoalFieldsState);
        $('btn-goal-reset').addEventListener('click', async () => {
            if (!await askConfirm('¿Reiniciar la meta? El progreso vuelve a cero desde ahora.')) return;
            state.settings.goalStart = Date.now();
            persistSettings();
            updateGoalFieldsState();
            forceGoalSync();
            showToast('Meta reiniciada', 'info');
        });
        if ('speechSynthesis' in window) {
            window.speechSynthesis.addEventListener('voiceschanged', () => {
                if (!els.modalSettings.classList.contains('hidden')) populateVoices($('cfg-voice').value);
            });
        }

        // Directo
        $('btn-open-session').addEventListener('click', openSessionModal);
        $('btn-close-session').addEventListener('click', closeSessionModal);
        $('btn-session-new').addEventListener('click', startNewSession);
        $('btn-session-obs').addEventListener('click', () => setSummaryOnObs(!summaryOnObs));
        $('btn-session-image').addEventListener('click', saveSessionImage);
        $('btn-session-copy').addEventListener('click', () => {
            const text = sessionSummaryText();
            const done = () => showToast('Resumen copiado al portapapeles', 'success');
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
            } else {
                fallbackCopy(text, done);
            }
        });


        // Probar el filtro de palabras con lo que está escrito (sin guardar)
        const censorPreview = () => {
            const txt = $('cfg-censor-test').value;
            const saved = state.settings.bannedWords;
            state.settings.bannedWords = $('cfg-banned-words').value;
            const out = txt ? censorText(txt, 'obs', true) : '';
            state.settings.bannedWords = saved;
            $('cfg-censor-result').textContent = txt ? 'En OBS: ' + out : '\u00a0';
        };
        $('cfg-censor-test').addEventListener('input', censorPreview);
        $('cfg-banned-words').addEventListener('input', censorPreview);

        // Cerrar modales tocando el fondo oscuro
        ['modal-settings', 'modal-session', 'modal-focus'].forEach(id => {
            const overlay = $(id);
            overlay.addEventListener('mousedown', (e) => {
                if (e.target !== overlay) return;
                if (id === 'modal-settings') requestCloseSettings();
                else if (id === 'modal-session') closeSessionModal();
                else window.closeFocusModal();
            });
        });

        // Atajos de teclado
        document.addEventListener('keydown', (e) => {
            const tag = (e.target && e.target.tagName) || '';
            if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || (e.target && e.target.isContentEditable)) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;

            const settingsOpen = !els.modalSettings.classList.contains('hidden');
            const sessionOpen = !$('modal-session').classList.contains('hidden');
            const dbOpen = els.modalDb && !els.modalDb.classList.contains('hidden');

            if (e.key === 'Escape') {
                if (!$('modal-link').classList.contains('hidden')) closeLinkModal();
                else if (settingsOpen) requestCloseSettings();
                else if (sessionOpen) closeSessionModal();
                else if (dbOpen) closeDbModal();
                else window.closeFocusModal();
                return;
            }
            if (settingsOpen || sessionOpen || dbOpen || !$('modal-link').classList.contains('hidden')) return;
            if (!state.settings.hotkeys || !$('tour').classList.contains('hidden')) return; // atajos apagados

            // Flechas y Enter: moverse por la lista y abrir la destacada (también se ve en el directo)
            const focusOpen = !els.modalFocus.classList.contains('hidden');
            const nav = { ArrowDown: 'down', ArrowUp: 'up', Enter: 'open' }[e.key];
            if (nav && !focusOpen && !personalView() && embedWin() && state.settings.readMode === true) { // solo en modo lectura (sin él, las flechas mueven la lista)
                if (nav === 'open' && e.target && e.target.closest && e.target.closest('button, a')) return;
                e.preventDefault();
                embedWin().postMessage({ type: 'EMBED_KEY', key: nav }, '*');
                return;
            }
            if (e.code === 'Space' || e.key === ' ') {
                e.preventDefault(); // evita que la barra "aprete" el último botón tocado
                hotkeyAction('next');
            } else {
                const k = { r: 'repeat', m: 'mark', s: 'stop', v: 'voice', b: 'sound', x: 'panic' }[String(e.key).toLowerCase()];
                if (k) hotkeyAction(k);
            }
        });

        forceGoalSync();
    }

    // Lo que hace cada atajo (teclas en la ventana, o Ctrl+Alt desde cualquier lado en la versión 2)
    function hotkeyAction(k) {
        if (k === 'next') readNext();
        else if (k === 'repeat') repeatLast();
        else if (k === 'mark') {
            const id = state.activeFocusId;
            if (id) { window.toggleReadState(id); window.closeFocusModal(); }
            else if (embedWin() && !personalView() && state.settings.readMode === true) embedWin().postMessage({ type: 'EMBED_KEY', key: 'mark' }, '*'); // la destacada en la lista
            else showToast('Abrí una donación (o usá Espacio) para marcarla con M', 'info');
        } else if (k === 'stop') {
            stopAllSpeech(); if (typeof stopLocalSpeech === 'function') stopLocalSpeech();
            showToast('Voz callada', 'info');
        } else if (k === 'panic') {
            // Limpia la pantalla de OBS y calla la voz de un golpe (las que están en espera no salen hasta que pase su tiempo)
            dismissOverlayAlert('all');
            stopAllSpeech(); if (typeof stopLocalSpeech === 'function') stopLocalSpeech();
            showToast('Pantalla de OBS limpia y voz callada', 'info');
        } else if (k === 'voice') els.btnToggleTts.click();
        else if (k === 'sound') els.btnToggleSound.click();
    }

    function fallbackCopy(text, done) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); done(); } catch (e) { showToast('No se pudo copiar', 'info'); }
        ta.remove();
    }

    // ==========================================================================
    // LINKS EN LOS MENSAJES
    // ==========================================================================
    // Detecta http(s)://..., www.... y dominios sueltos tipo "youtube.com/..." o "x.com/..."
    const URL_RE = /((?:https?:\/\/|www\.)[^\s<>"']+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|tv|ar|io|gg|ly|be|me|co|app|link|live|xyz|info)\b(?:\/[^\s<>"']*)?)/gi;

    const KNOWN_SITES = ['youtube.com', 'youtu.be', 'x.com', 'twitter.com', 'instagram.com', 'tiktok.com',
        'kick.com', 'twitch.tv', 'facebook.com', 'fb.watch', 'ceneka.net', 'spotify.com', 'open.spotify.com', 'reddit.com'];
    const SHORTENERS = ['bit.ly', 'tinyurl.com', 't.co', 'cutt.ly', 'goo.gl', 'is.gd', 'ow.ly', 'shorturl.at', 'rebrand.ly', 'tiny.cc', 'rb.gy'];

    // --- Protección contra el "doxxing accidental": parámetros que identifican a quien compartió el link ---
    const SHARE_PARAMS = ['si', 'pp', 'feature', 'igsh', 'igshid', 'img_index', 'fbclid', 'mibextid', 'rdid', 'share_url',
        'sfnsn', 'xmt', 'slof', 'gclid', 'dclid', 'msclkid', 'yclid', 'mc_eid', 'mc_cid', 'ref', 'ref_src', 'ref_url',
        'share_id', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_name',
        '_r', '_t', 'is_from_webapp', 'sender_device', 'share_app_id', 'share_item_id', 'share_link_id',
        'u_code', 'sec_uid', 'tt_from', 'share_author_id', 'social_sharing', 'dl_branch', 'cmpid', 'utm_id'];
    // Parámetros que en algunos sitios son datos útiles (minuto de un video, etc.) y solo se quitan donde son de rastreo
    const SITE_PARAMS = { 'x.com': ['s', 't'], 'twitter.com': ['s', 't'], 'reddit.com': ['context'], 'open.spotify.com': ['context'] };
    function stripTracking(href) {
        try {
            const u = new URL(href);
            const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
            // En YouTube "t" es el minuto del video: se deja. "pp" y "si" se sacan.
            const extra = SITE_PARAMS[host] || [];
            [...u.searchParams.keys()].forEach(k => {
                const kl = k.toLowerCase();
                if (SHARE_PARAMS.includes(kl) || extra.includes(kl) || kl.startsWith('utm_')) u.searchParams.delete(k);
            });
            let out = u.toString();
            if (!u.search) out = out.replace('?', '');
            return out;
        } catch (e) { return href; }
    }
    function trackingOn() { return state.settings.stripTracking !== false; }
    // Links que esconden al que comparte dentro del propio link (no se pueden limpiar sin abrirlos)
    function isShareShortLink(href) {
        try {
            const u = new URL(href);
            const h = u.hostname.toLowerCase().replace(/^www\./, '');
            return /^(vm|vt)\.tiktok\.com$/.test(h) || (h.endsWith('tiktok.com') && /^\/t\//.test(u.pathname)) ||
                (h.endsWith('facebook.com') && /^\/share\//.test(u.pathname)) || (h.endsWith('instagram.com') && /^\/share\//.test(u.pathname)) ||
                h === 'on.soundcloud.com' || h === 'spotify.link';
        } catch (e) { return false; }
    }

    function cleanUrlMatch(raw) {
        // Quita signos de puntuación pegados al final ("mirá esto: youtube.com/xyz).")
        return raw.replace(/[.,;:!?)\]]+$/, '');
    }

    function isLocalHost(hostname) {
        const h = String(hostname || '').toLowerCase().replace(/\.+$/, '').replace(/^\[|\]$/g, '');
        return h === 'localhost' || h.endsWith('.localhost') || /^127\./.test(h) || h === '0.0.0.0' ||
            h === '::' || h === '::1' || /^::ffff:(127\.|7f)/.test(h);
    }
    function parseLink(raw) {
        let href = cleanUrlMatch(raw);
        if (!/^https?:\/\//i.test(href)) href = 'https://' + href;
        try {
            const u = new URL(href);
            if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
            // Links a esta misma PC (localhost, 127.x, la propia app) no se muestran como link
            if (isLocalHost(u.hostname)) return null;
            const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
            const known = KNOWN_SITES.some(d => host === d || host.endsWith('.' + d));
            const shortener = SHORTENERS.includes(host);
            const finalHref = trackingOn() ? stripTracking(u.href) : u.href;
            return { href: finalHref, host, known, shortener, shareShort: isShareShortLink(u.href) };
        } catch (e) {
            return null;
        }
    }

    // Mensaje para el panel: texto escapado + links como botón
    function messageHTML(msg) {
        if (!msg) return '';
        msg = censorText(msg, 'panel');
        if (state.settings.linksInPanel === false) return escapeHTML(msg);
        let out = '', last = 0;
        String(msg).replace(URL_RE, (match, _g, offset) => {
            const clean = cleanUrlMatch(match);
            const link = parseLink(clean);
            out += escapeHTML(msg.slice(last, offset));
            if (link) {
                const cls = link.known ? 'known' : 'unknown';
                const icon = link.known ? 'fa-solid fa-link' : 'fa-solid fa-triangle-exclamation';
                const label = state.settings.panelLinkFull ? link.href.replace(/^https?:\/\//i, '') : link.host;
                out += `<button type="button" class="msg-link ${cls}${state.settings.panelLinkFull ? ' full' : ''}" data-url="${escapeHTML(link.href)}" title="${escapeHTML(link.href)}"><i class="${icon}"></i> ${escapeHTML(label)}</button>`;
                out += escapeHTML(match.slice(clean.length));
            } else {
                out += escapeHTML(match);
            }
            last = offset + match.length;
            return match;
        });
        out += escapeHTML(msg.slice(last));
        return out;
    }

    // Mensaje para OBS según la opción elegida: "🔗 link", "🔗 youtube.com" o la dirección completa
    function obsMessage(msg) {
        if (!msg) return '';
        const mode = state.settings.obsLinkMode || 'hide';
        if (mode === 'full') {
            if (!trackingOn()) return msg;
            // Se muestra la dirección, pero sin los datos de quién la compartió
            return String(msg).replace(URL_RE, m => {
                const clean = cleanUrlMatch(m), tail = m.slice(clean.length);
                const hadScheme = /^https?:\/\//i.test(clean);
                let out = stripTracking(hadScheme ? clean : 'https://' + clean);
                if (!hadScheme) out = out.replace(/^https:\/\//i, '');
                return out + tail;
            });
        }
        return String(msg).replace(URL_RE, m => {
            const tail = m.slice(cleanUrlMatch(m).length);
            if (mode === 'domain') {
                const l = parseLink(m);
                return '🔗 ' + (l ? l.host : 'link') + tail;
            }
            return '🔗 link' + tail;
        });
    }

    // Mensaje para la voz: NUNCA lee la dirección completa (aunque se muestre en pantalla)
    function spokenMessage(msg) {
        if (!msg) return '';
        const omit = state.settings.ttsLinkMode === 'omit';
        return String(msg).replace(URL_RE, m => {
            const tail = m.slice(cleanUrlMatch(m).length);
            if (omit) return tail + ' ';
            const l = parseLink(m);
            return (UI_EN ? (l ? ` ${l.host} link` : ' a link') : (l ? ` link de ${l.host}` : ' un link')) + tail + ' ';
        }).replace(/\s{2,}/g, ' ').trim();
    }

    let pendingLink = null;
    function openLinkModal(href) {
        const link = parseLink(href);
        if (!link) return;
        pendingLink = link;
        $('link-host').textContent = link.host;
        $('link-url').textContent = link.href;
        const warn = $('link-warning');
        if (link.shortener) {
            warn.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> Es un <strong>link acortado</strong>: no se sabe a qué sitio lleva realmente. Abrilo solo si confiás en quien lo mandó.';
            warn.className = 'link-warning danger';
        } else if (link.shareShort) {
            warn.innerHTML = '<i class="fa-solid fa-user-secret"></i> Es un <strong>link para compartir</strong> que guarda adentro quién lo compartió: al abrirlo, la red puede mostrar "Fulano te compartió esto" con su perfil. No lo abras en una pantalla que esté saliendo al aire.';
            warn.className = 'link-warning danger';
        } else if (!link.known) {
            warn.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> <strong>Sitio no reconocido.</strong> Revisá la dirección antes de abrirlo y no lo abras en una pantalla que esté saliendo al aire.';
            warn.className = 'link-warning';
        } else {
            warn.innerHTML = '<i class="fa-solid fa-circle-check"></i> Sitio conocido. Igual revisalo antes de mostrarlo en vivo.';
            warn.className = 'link-warning ok';
        }
        $('modal-link').classList.remove('hidden');
    }

    function closeLinkModal() {
        $('modal-link').classList.add('hidden');
        pendingLink = null;
    }

    function initLinks() {
        // Clic en un link de una tarjeta o de la vista en grande (sin abrir la tarjeta)
        document.addEventListener('click', (e) => {
            const btn = e.target.closest('.msg-link');
            if (!btn) return;
            e.preventDefault();
            e.stopPropagation();
            openLinkModal(btn.dataset.url);
        }, true);

        $('btn-link-cancel').addEventListener('click', closeLinkModal);
        $('btn-close-link').addEventListener('click', closeLinkModal);
        $('modal-link').addEventListener('mousedown', (e) => { if (e.target.id === 'modal-link') closeLinkModal(); });
        $('btn-link-open').addEventListener('click', () => {
            if (!pendingLink) return;
            // Siempre en el navegador predeterminado de la persona, nunca en una ventana de la app
            if (TAURI) TAURI.core.invoke('open_link', { url: pendingLink.href }).catch(() => showToast('No se pudo abrir el link', 'warning'));
            else window.open(pendingLink.href, '_blank', 'noopener,noreferrer');
            closeLinkModal();
        });
        $('btn-link-copy').addEventListener('click', () => {
            if (!pendingLink) return;
            const text = pendingLink.href;
            const done = () => showToast('Link copiado', 'success');
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
            } else {
                fallbackCopy(text, done);
            }
        });
    }

    // ==========================================================================
    // TEMAS DE COLORES (panel y ventana de OBS)
    // ==========================================================================
    const THEMES = {
        oscuro:  { label: 'Oscuro',        mode: 'dark',  accent: '#8B5CF6', accent2: '#FF2E4D', classic: true },
        claro:   { label: 'Claro',         mode: 'light', accent: '#7C3AED', accent2: '#E11D48' },
        verde:   { label: 'Verde neón',    mode: 'dark',  accent: '#00E676', accent2: '#00BFA5' },
        violeta: { label: 'Violeta',       mode: 'dark',  accent: '#B14CFF', accent2: '#FF3CAC' },
        fuego:   { label: 'Rojo / Naranja', mode: 'dark', accent: '#FF5A1F', accent2: '#FFB300' },
        cyan:    { label: 'Cyan / Azul',   mode: 'dark',  accent: '#00C2FF', accent2: '#00FFC8' },
        custom:  { label: 'Personalizado', mode: 'dark',  accent: null,      accent2: null },
        // Animados: se eligen en su propia ventana (tocando "Animados")
        xfiles:     { label: 'OVNI',            mode: 'dark', accent: '#00FF41', accent2: '#39FF14', fx: 'xfiles',      anim: true, emoji: '🛸', desc: 'Negro con verde fosforescente' },
        navidad:    { label: 'Navidad',         mode: 'dark', accent: '#E53935', accent2: '#2ECC71', fx: 'navidad',     anim: true, emoji: '🎄', desc: 'Rojo y verde navideño' },
        nieve:      { label: 'Nieve',           mode: 'dark', accent: '#7FD6FF', accent2: '#E6F6FF', fx: 'nieve',       anim: true, emoji: '❄️', desc: 'Celeste helado' },
        anionuevo:  { label: 'Año Nuevo',       mode: 'dark', accent: '#F6C744', accent2: '#FF5DA2', fx: 'anionuevo',   anim: true, emoji: '🥂', desc: 'Dorado y rosa de fiesta' },
        halloween:  { label: 'Halloween',       mode: 'dark', accent: '#FF7518', accent2: '#A55EEA', fx: 'halloween',   anim: true, emoji: '🎃', desc: 'Naranja y violeta' },
        argentina:  { label: 'Argentina',       mode: 'dark', accent: '#74ACDF', accent2: '#F6B40E', fx: 'argentina',   anim: true, emoji: '☀️', desc: 'Celeste y dorado' },
        julio4:     { label: '4 de Julio',      mode: 'dark', accent: '#3C6EF0', accent2: '#E63946', fx: 'julio4',      anim: true, emoji: '🎆', desc: 'Azul y rojo' },
        sanvalentin:{ label: 'San Valentín',    mode: 'dark', accent: '#FF4D8D', accent2: '#FF99C2', fx: 'sanvalentin', anim: true, emoji: '💘', desc: 'Rosa y fucsia' },
        primavera:  { label: 'Primavera',       mode: 'dark', accent: '#FF8FB1', accent2: '#8BD17C', fx: 'primavera',   anim: true, emoji: '🌸', desc: 'Rosa y verde suave' },
        plata:      { label: 'Lluvia de plata', mode: 'dark', accent: '#2ECC71', accent2: '#F1C40F', fx: 'plata',       anim: true, emoji: '💸', desc: 'Verde billete y dorado' },
        estrellas:  { label: 'Cielo con estrellas', mode: 'dark', accent: '#8EA8FF', accent2: '#FFE9B8', fx: 'estrellas', anim: true, emoji: '✨', desc: 'Azul de noche y crema' },
        aurora:     { label: 'Aurora boreal',   mode: 'dark', accent: '#3DFFB0', accent2: '#7A5CFF', fx: 'aurora',      anim: true, emoji: '🌌', desc: 'Verde aurora y violeta' },
        lluvia:     { label: 'Lluvia',          mode: 'dark', accent: '#5DA9E9', accent2: '#C9DDF2', fx: 'lluvia',      anim: true, emoji: '🌧️', desc: 'Azul lluvia' },
        tormenta:   { label: 'Tormenta',        mode: 'dark', accent: '#9DB4FF', accent2: '#FFD43B', fx: 'tormenta',    anim: true, emoji: '⛈️', desc: 'Azul tormenta y amarillo rayo' },
        otono:      { label: 'Otoño',           mode: 'dark', accent: '#E8590C', accent2: '#FAB005', fx: 'otono',       anim: true, emoji: '🍁', desc: 'Naranja y ocre' },
        burbujas:   { label: 'Burbujas',        mode: 'dark', accent: '#5DE2FF', accent2: '#FF8FD8', fx: 'burbujas',    anim: true, emoji: '🫧', desc: 'Celeste y rosa' },
        luciernagas:{ label: 'Luciérnagas',     mode: 'dark', accent: '#C6FF4A', accent2: '#2F9E44', fx: 'luciernagas', anim: true, emoji: '🌙', desc: 'Verde lima' },
        fiesta:     { label: 'Fiesta',          mode: 'dark', accent: '#FF4D6D', accent2: '#FFD60A', fx: 'fiesta',      anim: true, emoji: '🎉', desc: 'Rojo y amarillo' }
    };
    const ANIM_KEYS = Object.keys(THEMES).filter(k => THEMES[k].anim);
    // Son solo colores: se llaman por su color (el nombre del efecto queda como referencia)
    ANIM_KEYS.forEach(k => { const t = THEMES[k]; t.fxName = t.label; t.label = t.desc; });
    // Íconos y nombres de los efectos (íconos de la app: se ven en cualquier Windows)
    const FX_META = {
        '': { n: 'Ninguno', i: 'ban', c: '#9AA3B5' }, none: { n: 'Ninguno', i: 'ban', c: '#9AA3B5' }, propio: { n: 'Tu efecto (emojis)', i: 'face-smile-wink', c: '#FFD166' },
        lluvia: { n: 'Lluvia', i: 'cloud-rain', c: '#5DA9E9' }, lluviafuerte: { n: 'Lluvia fuerte', i: 'cloud-showers-heavy', c: '#3C8DDA' },
        nieve: { n: 'Nieve', i: 'snowflake', c: '#9AD8FF' }, papelitos: { n: 'Papelitos', i: 'burst', c: '#FF4D6D' },
        otono: { n: 'Hojas de otoño', i: 'leaf', c: '#F08C3A' }, primavera: { n: 'Pétalos', i: 'spa', c: '#FF8FB1' },
        burbujas: { n: 'Burbujas', i: 'soap', c: '#5DE2FF' }, brillos: { n: 'Brillitos', i: 'wand-magic-sparkles', c: '#FFE08A' },
        polvo: { n: 'Polvo flotando', i: 'feather', c: '#E9D8B4' }, bokeh: { n: 'Luces desenfocadas', i: 'circle-dot', c: '#C77DFF' },
        fugaces: { n: 'Estrellas fugaces', i: 'meteor', c: '#FFD166' }, niebla: { n: 'Niebla', i: 'smog', c: '#C9D3DE' },
        rayos: { n: 'Rayos', i: 'bolt', c: '#9DB4FF' }, corazones: { n: 'Corazones', i: 'heart', c: '#FF4D8D' },
        plata: { n: 'Lluvia de plata', i: 'money-bill-wave', c: '#2ECC71' },
        fuego: { n: 'Fuego', i: 'fire', c: '#FF7A1A' }, matrix: { n: 'Lluvia de código', i: 'terminal', c: '#00FF41' },
        globos: { n: 'Globos', i: 'gift', c: '#FF4D6D' }, monedas: { n: 'Monedas', i: 'coins', c: '#F6C744' },
        notas: { n: 'Notas musicales', i: 'music', c: '#B79CFF' }, pixelhearts: { n: 'Corazones 8 bits', i: 'gamepad', c: '#FF3B5C' },
        estrellas: { n: 'Cielo con estrellas', i: 'moon', c: '#8EA8FF' }, aurora: { n: 'Aurora boreal', i: 'star', c: '#3DFFB0' },
        tormenta: { n: 'Tormenta', i: 'cloud-bolt', c: '#9DB4FF' }, luciernagas: { n: 'Luciérnagas', i: 'bug', c: '#C6FF4A' },
        navidad: { n: 'Navidad', i: 'tree', c: '#2ECC71' }, halloween: { n: 'Halloween', i: 'ghost', c: '#FF7518' },
        argentina: { n: 'Argentina', i: 'sun', c: '#F6B40E' }, julio4: { n: '4 de Julio', i: 'flag-usa', c: '#E63946' },
        anionuevo: { n: 'Año Nuevo', i: 'champagne-glasses', c: '#F6C744' }, sanvalentin: { n: 'San Valentín', i: 'heart', c: '#FF4D8D' },
        fiesta: { n: 'Fiesta', i: 'masks-theater', c: '#FFD60A' }, xfiles: { n: 'OVNI', i: 'shuttle-space', c: '#00FF41' }
    };
    const FX_THEME = { xfiles: 'xfiles', navidad: 'navidad', nieve: 'nieve', anionuevo: 'anionuevo', halloween: 'halloween', argentina: 'argentina', julio4: 'julio4',
        sanvalentin: 'sanvalentin', corazones: 'sanvalentin', primavera: 'primavera', plata: 'plata', estrellas: 'estrellas', fugaces: 'estrellas', aurora: 'aurora',
        lluvia: 'lluvia', lluviafuerte: 'lluvia', tormenta: 'tormenta', rayos: 'tormenta', otono: 'otono', burbujas: 'burbujas', luciernagas: 'luciernagas', fiesta: 'fiesta', papelitos: 'fiesta', matrix: 'xfiles', fuego: 'halloween', monedas: 'plata', globos: 'fiesta', pixelhearts: 'sanvalentin' };
    const FX_GROUPS = [
        { t: 'Cosas que caen o flotan', d: '', i: 'cloud-rain', k: ['lluvia', 'lluviafuerte', 'nieve', 'papelitos', 'otono', 'primavera', 'burbujas', 'brillos', 'polvo', 'bokeh', 'fugaces', 'niebla', 'rayos', 'corazones', 'plata', 'fuego', 'matrix', 'globos', 'monedas', 'notas', 'pixelhearts'] },
        { t: 'Cielos de noche', d: '', i: 'moon', k: ['estrellas', 'aurora', 'tormenta', 'luciernagas', 'xfiles'] },
        { t: 'De fechas especiales', d: '', i: 'calendar-days', k: ['navidad', 'halloween', 'argentina', 'julio4', 'anionuevo', 'sanvalentin', 'fiesta'] }
    ];
    // Luminancia (0 oscuro … 1 claro) para elegir sombra y textos que se lean
    function lumOf(hex) {
        const [r, g, b] = hexToRgb(hex).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }

    function hexToRgb(hex) {
        let h = String(hex || '').replace('#', '').trim();
        if (h.length === 3) h = h.split('').map(c => c + c).join('');
        const n = parseInt(h, 16);
        if (isNaN(n) || h.length !== 6) return [139, 92, 246];
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    function rgbToHex(rgb) { return '#' + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join(''); }
    function mix(a, b, t) { const A = hexToRgb(a), B = hexToRgb(b); return rgbToHex(A.map((v, i) => v + (B[i] - v) * t)); }
    function rgbStr(hex) { return hexToRgb(hex).join(', '); }

    // Texto oscuro sobre acentos muy claros (verde fluo, amarillo...) para que se lea bien
    function onAccentColor(hex) {
        const [r, g, b] = hexToRgb(hex).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
        const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        return L > 0.4 ? '#04140A' : '#FFFFFF';
    }

    // Arma todos los colores del tema a partir del color de acento
    function resolveTheme(key, customAccent, customText) {
        const t = THEMES[key] || THEMES.oscuro;
        const accent = key === 'custom' ? (/^#[0-9a-fA-F]{6}$/.test(customAccent || '') ? customAccent : '#00E676') : t.accent;
        const accent2 = key === 'custom' ? mix(accent, '#FFFFFF', 0.35) : t.accent2;
        const light = t.mode === 'light';
        let bg, card, header, toolbar, modal, obsBg;
        if (t.fx === 'xfiles') {
            // Negro puro para que se vean las estrellas
            bg = '#000000'; card = '#03120A'; header = '#000000'; toolbar = '#010805'; modal = '#04110A'; obsBg = '#010A05';
        } else if (t.fx) {
            // Temas animados: casi negro con un toque del color, para que se vea la animación
            bg = mix('#000000', accent, 0.03); card = mix('#05070B', accent, 0.12); header = mix('#000000', accent, 0.05);
            toolbar = mix('#020305', accent, 0.06); modal = mix('#06080D', accent, 0.10); obsBg = mix('#020305', accent, 0.10);
        } else if (t.classic) {
            bg = '#0B0E14'; card = '#161B26'; header = '#0F141E'; toolbar = '#121823'; modal = '#121722'; obsBg = '#0E121C';
        } else if (light) {
            bg = mix('#EEF0F5', accent, 0.04); card = '#FFFFFF'; header = '#FFFFFF'; toolbar = '#FFFFFF'; modal = '#FFFFFF'; obsBg = '#FFFFFF';
        } else {
            bg = mix('#07090D', accent, 0.06); card = mix('#141922', accent, 0.07); header = mix('#0D1118', accent, 0.06);
            toolbar = mix('#10141C', accent, 0.06); modal = mix('#11151F', accent, 0.06); obsBg = mix('#0B0F17', accent, 0.08);
        }
        // Color de las letras: el elegido en "Personalizado", o el normal del tema
        const text = key === 'custom' && /^#[0-9a-fA-F]{6}$/.test(customText || '') ? customText : (light ? '#111827' : '#F3F4F6');
        const textBg = light ? '#FFFFFF' : card;
        return {
            key, mode: t.mode, accent, accent2, fx: t.fx || '',
            text, customText: text !== (light ? '#111827' : '#F3F4F6'),
            textSecondary: mix(text, textBg, 0.38), textMuted: mix(text, textBg, 0.55),
            // Sombra de las letras en OBS: oscura si el texto es claro, blanca si el texto es oscuro
            shadowRgb: lumOf(text) > 0.35 ? '0, 0, 0' : '255, 255, 255',
            onAccent: onAccentColor(accent),
            accentRgb: rgbStr(accent),
            accentSoft: light ? mix(accent, '#000000', 0.15) : mix(accent, '#FFFFFF', 0.45),
            accentDark: mix(accent, '#000000', 0.3),
            glow2Rgb: rgbStr(accent2),
            bg, card, header, toolbar, modal, obsBgRgb: rgbStr(obsBg)
        };
    }

    function applyTheme(key, customAccent, customText) {
        const th = resolveTheme(key ?? state.settings.theme, customAccent ?? state.settings.customAccent, customText ?? state.settings.customText);
        const r = document.documentElement;
        r.dataset.theme = th.mode;
        // Los temas ahora son solo colores: las animaciones se eligen en Diseño → OBS → Efecto animado de fondo
        r.dataset.fx = '';
        delete r.dataset.anim;
        setTimeout(() => { try { applyPanelFx(); } catch (e) {} }, 0);
        if (th.customText) {
            r.style.setProperty('--text-primary', th.text);
            r.style.setProperty('--text-secondary', th.textSecondary);
            r.style.setProperty('--text-muted', th.textMuted);
        } else ['--text-primary', '--text-secondary', '--text-muted'].forEach(k => r.style.removeProperty(k));
        const set = (k, v) => r.style.setProperty(k, v);
        set('--accent', th.accent);
        set('--accent-rgb', th.accentRgb);
        set('--on-accent', th.onAccent);
        set('--accent-soft', th.accentSoft);
        set('--accent-dark', th.accentDark);
        set('--glow2-rgb', th.glow2Rgb);
        set('--modal-bg', th.modal);
        if (th.mode === 'light') {
            ['--bg-dark', '--bg-card', '--bg-card-hover', '--bg-header', '--bg-toolbar'].forEach(k => r.style.removeProperty(k));
            set('--bg-dark', th.bg);
        } else {
            set('--bg-dark', th.bg);
            set('--bg-card', `rgba(${rgbStr(th.card)}, ${th.fx ? 0.32 : 0.85})`);
            set('--bg-card-hover', `rgba(${rgbStr(mix(th.card, '#FFFFFF', 0.05))}, ${th.fx ? 0.72 : 0.95})`);
            set('--bg-header', `rgba(${rgbStr(th.header)}, ${th.fx ? 0.55 : 0.9})`);
            set('--bg-toolbar', `rgba(${rgbStr(th.toolbar)}, ${th.fx ? 0.5 : 0.85})`);
        }
        if (th.mode === 'light' || (THEMES[th.key] || {}).classic) {
            r.style.removeProperty('--item-bg');
            r.style.removeProperty('--field-bg');
        } else {
            set('--item-bg', `rgba(${rgbStr(mix(th.card, '#FFFFFF', 0.05))}, ${th.fx ? 0.62 : 0.92})`);
            lastPanelCard = { rgb: rgbStr(mix(th.card, '#FFFFFF', 0.05)), alpha: th.fx ? 0.62 : 0.92 };
            set('--field-bg', mix(th.modal, '#000000', 0.15));
        }
        currentThemeForObs = th;
        sendObsStyle();
        // El fondo regulable de las tarjetas del panel depende del tema
        try { applyPanelCard(document.getElementById('modal-settings') && !document.getElementById('modal-settings').classList.contains('hidden') ? panelCardForm() : null); } catch (e) {}
    }
    var currentThemeForObs = null;

    function renderThemePicker(selected) {
        const wrap = $('theme-picker');
        if (!wrap) return;
        const animSel = THEMES[selected] && THEMES[selected].anim ? selected : '';
        const animTile = `<button type="button" class="theme-swatch anim-swatch ${animSel ? 'active' : ''}" data-anim-open="1" title="Más temas de colores (fechas y ocasiones)">
                <span class="swatch-preview anim-preview"><span class="anim-emojis">${animSel ? `<i class="fa-solid fa-${(FX_META[THEMES[animSel].fx] || {}).i || 'palette'}" style="color:${THEMES[animSel].accent}"></i>` : '<i class="fa-solid fa-tree" style="color:#2ECC71"></i> <i class="fa-solid fa-ghost" style="color:#FF7518"></i> <i class="fa-solid fa-sun" style="color:#F6B40E"></i>'}</span></span>
                <span class="swatch-label"><i class="fa-solid fa-palette"></i> ${animSel ? THEMES[animSel].label : 'Especiales'}</span>
            </button>`;
        wrap.innerHTML = Object.keys(THEMES).filter(k => !THEMES[k].anim).map(k => {
            const t = THEMES[k];
            const acc = k === 'custom' ? ($('cfg-custom-accent') ? $('cfg-custom-accent').value : state.settings.customAccent) : t.accent;
            const th = resolveTheme(k, acc);
            const bg = t.mode === 'light' ? '#F4F5F8' : th.bg;
            return `<button type="button" class="theme-swatch ${k === selected ? 'active' : ''}" data-theme-key="${k}" title="${t.label}">
                <span class="swatch-preview" style="background:${bg}">
                    <span class="swatch-bar" style="background:${th.accent}"></span>
                    <span class="swatch-bar short" style="background:${th.accent2}"></span>
                </span>
                <span class="swatch-label">${k === 'custom' ? '<i class="fa-solid fa-palette"></i> ' : ''}${t.label}</span>
            </button>`;
        }).join('').replace('<button type="button" class="theme-swatch ' + (selected === 'custom' ? 'active' : '') + '" data-theme-key="custom"', animTile + '<button type="button" class="theme-swatch ' + (selected === 'custom' ? 'active' : '') + '" data-theme-key="custom"');
    }

    // ---- Ventana de temas animados: se esconde Opciones para ver la animación en el panel de verdad ----
    function renderAnimGrid() {
        const g = $('anim-grid');
        if (!g) return;
        g.innerHTML = ANIM_KEYS.map(k => {
            const t = THEMES[k];
            return `<button type="button" class="anim-tile ${themeDraft === k ? 'active' : ''}" data-theme-key="${k}" style="--c1:${t.accent};--c2:${t.accent2}">
                <span class="anim-tile-dots"><i style="background:${t.accent}"></i><i style="background:${t.accent2}"></i></span><strong>${escapeHTML(t.label)}</strong><small><span>Combina con el efecto</span> <b>${escapeHTML(t.fxName)}</b></small></button>`;
        }).join('');
    }
    var animPrevTheme = null;
    function openAnimPicker() {
        animPrevTheme = themeDraft || state.settings.theme;
        renderAnimGrid();
        $('modal-settings').classList.add('anim-peek');
        $('anim-picker').classList.remove('hidden');
    }
    function closeAnimPicker(keep) {
        if (!keep && animPrevTheme) { themeDraft = animPrevTheme; applyTheme(themeDraft, $('cfg-custom-accent').value, customTextValue()); }
        $('anim-picker').classList.add('hidden');
        $('modal-settings').classList.remove('anim-peek');
        renderThemePicker(themeDraft || state.settings.theme);
    }
    function customTextValue() { return $('cfg-custom-text-auto') && $('cfg-custom-text-auto').checked ? '' : ($('cfg-custom-text') ? $('cfg-custom-text').value : ''); }

    // ==========================================================================
    // APARIENCIA: colores por plataforma, fondo del panel, tema y fondo de OBS
    // ==========================================================================
    // Ceneka pasó a ámbar (antes violeta, casi igual al de Twitch)
    const PLATFORM_COLOR_DEFAULTS = { ceneka: '#F59E0B', youtube: '#FF2E4D', twitch: '#9146FF', kick: '#53FC18' };
    const PLATFORM_COLOR_VARS = { ceneka: '--ceneka-purple', youtube: '--youtube-red', twitch: '--twitch-purple', kick: '--kick-green' };
    const MAX_BG_BYTES = 8 * 1024 * 1024;
    const CHROMA_COLORS = ['#FF00FF', '#00FF00', '#0000FF'];
    var lookDraft = null; // vista previa sin guardar
    var lastPanelCard; // fondo de tarjeta del tema actual (para el fondo regulable del panel)

    function cleanColor(c, def) { return /^#[0-9a-fA-F]{6}$/.test(c || '') ? c : def; }
    function platformColorsFrom(src) {
        const pc = src || {};
        const out = {};
        PLATFORM_KEYS.forEach(k => { out[k] = cleanColor(pc[k], PLATFORM_COLOR_DEFAULTS[k]); });
        if (['#8B5CF6', '#FFC400'].includes(String(out.ceneka).toUpperCase())) out.ceneka = PLATFORM_COLOR_DEFAULTS.ceneka; // colores viejos de fábrica
        return out;
    }
    function look() {
        const st = state.settings;
        const base = {
            platformColors: platformColorsFrom(st.platformColors),
            panelBg: Object.assign({ type: 'theme', color: '#0B0E14', dim: 0.5, ver: 0, name: '' }, st.panelBg || {}),
            obsTheme: st.obsTheme || 'same',
            obsCustomAccent: cleanColor(st.obsCustomAccent, '#00E676'),
            obsCustomText: cleanColor(st.obsCustomText, ''),
            obsCardColor: cleanColor(st.obsCardColor, ''),
            obsBg: (function () {
                const ob = Object.assign({ type: 'theme', color: '#000000', fit: 'cover', dim: 0.3, ver: 0, name: '', alpha: 100, fx: '', front: 0 }, st.obsBg || {});
                // Antes la animación venía con el tema de OBS: si lo tenías elegido, pasa a ser el efecto
                const tf = st.obsTheme && st.obsTheme !== 'same' && THEMES[st.obsTheme] && THEMES[st.obsTheme].fx;
                if (!ob.fx && tf) { ob.fx = tf; if (!ob.fxBg) ob.fxBg = 'on'; }
                return ob;
            })()
        };
        return Object.assign(base, lookDraft || {});
    }

    function applyPlatformColors(pc) {
        const r = document.documentElement.style;
        PLATFORM_KEYS.forEach(k => {
            r.setProperty(PLATFORM_COLOR_VARS[k], pc[k]);
            r.setProperty('--pc-' + k + '-rgb', rgbStr(pc[k]));
            // Letra que se lee encima de ese color (oscura sobre amarillo o verde claro, blanca sobre el resto)
            r.setProperty('--pc-' + k + '-ink', lumOf(pc[k]) > 0.3 ? '#111111' : '#FFFFFF');
        });
    }

    var panelBgUrl = null, panelBgVer = -1;
    function applyPanelBackground(bg) {
        const r = document.documentElement, b = document.body;
        const clear = () => { r.style.removeProperty('background'); b.style.removeProperty('background'); r.classList.remove('custom-bg'); };
        if (!bg || bg.type === 'theme') { clear(); return; }
        if (bg.type === 'color') {
            r.style.setProperty('background', cleanColor(bg.color, '#0B0E14'), 'important');
            b.style.setProperty('background', 'transparent', 'important');
            r.classList.add('custom-bg');
            return;
        }
        if (bg.type === 'image' && window.SDStore) {
            const paint = () => {
                if (!panelBgUrl) { clear(); return; }
                const d = clampNum(bg.dim, 0, 0.85, 0.5);
                r.style.setProperty('background', `linear-gradient(rgba(0,0,0,${d}), rgba(0,0,0,${d})), url("${panelBgUrl}") center / cover no-repeat fixed`, 'important');
                b.style.setProperty('background', 'transparent', 'important');
                r.classList.add('custom-bg');
            };
            if (panelBgVer === bg.ver && panelBgUrl) { paint(); return; }
            SDStore.get('panelBg').then(blob => {
                if (panelBgUrl) URL.revokeObjectURL(panelBgUrl);
                panelBgUrl = blob ? URL.createObjectURL(blob) : null;
                panelBgVer = bg.ver;
                paint();
            });
        }
    }

    function applyLook() {
        const lk = look();
        applyPlatformColors(lk.platformColors);
        applyPanelBackground(lk.panelBg);
        sendObsStyle();
    }

    function fillLookForm() {
        const lk = look();
        PLATFORM_KEYS.forEach(k => { $('cfg-color-' + k).value = lk.platformColors[k]; });
        $('cfg-panel-bg-type').value = lk.panelBg.type;
        $('cfg-panel-bg-color').value = cleanColor(lk.panelBg.color, '#0B0E14');
        $('cfg-panel-bg-dim').value = clampNum(lk.panelBg.dim, 0, 0.85, 0.5);
        $('panel-bg-name').textContent = lk.panelBg.name || 'Sin imagen';
        $('panel-bg-name').dataset.ver = lk.panelBg.ver || 0;
        const sel = $('cfg-obs-theme');
        sel.innerHTML = '<option value="same">Igual que el panel</option>' +
            Object.keys(THEMES).filter(k => !THEMES[k].anim).map(k => `<option value="${k}">${THEMES[k].label}</option>`).join('') +
            '<optgroup label="Especiales">' + ANIM_KEYS.map(k => `<option value="${k}">${THEMES[k].label}</option>`).join('') + '</optgroup>';
        sel.value = THEMES[lk.obsTheme] ? lk.obsTheme : 'same';
        $('cfg-obs-custom-accent').value = lk.obsCustomAccent;
        $('cfg-obs-custom-text-auto').checked = !lk.obsCustomText;
        $('cfg-obs-custom-text').value = lk.obsCustomText || '#FFFFFF';
        $('cfg-obs-custom-text').disabled = !lk.obsCustomText;
        $('cfg-obs-card-color-auto').checked = !lk.obsCardColor;
        $('cfg-obs-card-color').value = lk.obsCardColor || '#14161F';
        $('cfg-obs-card-color').disabled = !lk.obsCardColor;
        $('cfg-obs-bg-type').value = lk.obsBg.type;
        $('cfg-obs-bg-color').value = cleanColor(lk.obsBg.color, '#000000');
        $('cfg-obs-bg-fit').value = lk.obsBg.fit || 'cover';
        $('cfg-obs-chroma').value = CHROMA_COLORS.includes(lk.obsBg.chroma) ? lk.obsBg.chroma : '#FF00FF';
        $('cfg-obs-bg-dim').value = clampNum(lk.obsBg.dim, 0, 0.85, 0.3);
        $('cfg-obs-bg-alpha').value = clampNum(lk.obsBg.alpha, 0, 100, 100);
        // Antes había una sola barra: si no hay una propia del efecto, arranca igual que la del fondo
        $('cfg-obs-fx-alpha').value = clampNum(lk.obsBg.fxAlpha !== undefined ? lk.obsBg.fxAlpha : lk.obsBg.alpha, 0, 100, 100);
        $('lbl-obs-fx-alpha').textContent = $('cfg-obs-fx-alpha').value + '%';
        // Antes había "como viene": los que traían cielo quedan con fondo, el resto sin fondo (se ve igual que antes)
        { let v = lk.obsBg.fxBg;
          if (v !== 'on' && v !== 'off') { const f = lk.obsBg.fx || ''; v = ['estrellas', 'aurora', 'tormenta', 'luciernagas', 'xfiles'].includes(f) || (f === '' && ['estrellas', 'aurora', 'tormenta', 'luciernagas', 'xfiles'].includes((THEMES[(!lk.obsTheme || lk.obsTheme === 'same') ? state.settings.theme : lk.obsTheme] || {}).fx)) ? 'on' : 'off'; }
          $('cfg-obs-fx-bg').checked = v === 'on'; }
        $('lbl-obs-bg-alpha').textContent = $('cfg-obs-bg-alpha').value + '%';
        $('cfg-obs-bg-fx').value = OBS_BG_FX.includes(lk.obsBg.fx) ? lk.obsBg.fx : '';
        customFx = cleanCustomFx(lk.obsBg.custom);
        try { syncBgFrontRow(); renderFxPicker(); } catch (e) {}
        $('cfg-obs-bg-front').value = clampNum(lk.obsBg.front, 0, 100, 0);
        $('lbl-obs-bg-front').textContent = $('cfg-obs-bg-front').value + '%';
        $('obs-bg-name').textContent = lk.obsBg.name || 'Sin imagen';
        $('obs-bg-name').dataset.ver = lk.obsBg.ver || 0;
        updateLookFormState();
    }

    function readLookForm() {
        const pc = {};
        PLATFORM_KEYS.forEach(k => { pc[k] = cleanColor($('cfg-color-' + k).value, PLATFORM_COLOR_DEFAULTS[k]); });
        return {
            platformColors: pc,
            panelBg: {
                type: $('cfg-panel-bg-type').value, color: $('cfg-panel-bg-color').value,
                dim: clampNum($('cfg-panel-bg-dim').value, 0, 0.85, 0.5),
                ver: parseInt($('panel-bg-name').dataset.ver) || 0,
                name: $('panel-bg-name').textContent === 'Sin imagen' ? '' : $('panel-bg-name').textContent
            },
            obsTheme: $('cfg-obs-theme').value || 'same',
            obsCustomAccent: cleanColor($('cfg-obs-custom-accent').value, '#00E676'),
            obsCustomText: $('cfg-obs-custom-text-auto').checked ? '' : cleanColor($('cfg-obs-custom-text').value, ''),
            obsCardColor: $('cfg-obs-card-color-auto').checked ? '' : cleanColor($('cfg-obs-card-color').value, ''),
            obsBg: {
                type: $('cfg-obs-bg-type').value, color: $('cfg-obs-bg-color').value,
                fit: $('cfg-obs-bg-fit').value || 'cover',
                chroma: CHROMA_COLORS.includes($('cfg-obs-chroma').value) ? $('cfg-obs-chroma').value : '#FF00FF',
                dim: clampNum($('cfg-obs-bg-dim').value, 0, 0.85, 0.3),
                alpha: Math.round(clampNum($('cfg-obs-bg-alpha').value, 0, 100, 100)),
                fxAlpha: Math.round(clampNum($('cfg-obs-fx-alpha').value, 0, 100, 100)),
                fxBg: $('cfg-obs-fx-bg').checked ? 'on' : 'off',
                custom: Object.assign({}, customFx),
                fx: OBS_BG_FX.includes($('cfg-obs-bg-fx').value) ? $('cfg-obs-bg-fx').value : '',
                front: Math.round(clampNum($('cfg-obs-bg-front').value, 0, 100, 0)),
                ver: parseInt($('obs-bg-name').dataset.ver) || 0,
                name: $('obs-bg-name').textContent === 'Sin imagen' ? '' : $('obs-bg-name').textContent
            }
        };
    }

    const OBS_BG_FX = ['', 'none', 'propio', 'lluvia', 'lluviafuerte', 'nieve', 'papelitos', 'otono', 'primavera', 'burbujas', 'brillos', 'polvo', 'bokeh', 'fugaces', 'niebla', 'rayos', 'corazones', 'plata', 'fuego', 'matrix', 'globos', 'monedas', 'notas', 'pixelhearts', 'estrellas', 'aurora', 'tormenta', 'luciernagas', 'navidad', 'halloween', 'argentina', 'julio4', 'anionuevo', 'sanvalentin', 'fiesta', 'xfiles'];
    function updateLookFormState() {
        const pt = $('cfg-panel-bg-type').value, ot = $('cfg-obs-bg-type').value;
        $('cfg-panel-bg-color').classList.toggle('hidden', pt !== 'color');
        $('panel-bg-file-row').classList.toggle('hidden', pt !== 'image');
        $('panel-bg-dim-row').classList.toggle('hidden', pt !== 'image');
        $('cfg-obs-bg-color').classList.toggle('hidden', ot !== 'color');
        $('obs-bg-file-row').classList.toggle('hidden', ot !== 'image');
        $('obs-bg-fit-row').classList.toggle('hidden', ot !== 'image');
        $('obs-bg-dim-row').classList.toggle('hidden', ot !== 'image');
        $('obs-bg-alpha-row').classList.toggle('hidden', ot !== 'image' && ot !== 'color');
        $('obs-chroma-row').classList.toggle('hidden', ot !== 'chroma');
        $('obs-chroma-help').classList.toggle('hidden', ot !== 'chroma');
        // Bordes y brillo: "Automático" sigue al efecto (o al panel); al elegir un color pasa a Personalizado
        const accAuto = $('cfg-obs-theme').value !== 'custom';
        $('cfg-obs-accent-auto').checked = accAuto;
        $('cfg-obs-custom-accent').disabled = accAuto;
        if (accAuto) { const tk = $('cfg-obs-theme').value; const t = tk === 'same' ? THEMES[state.settings.theme] : THEMES[tk]; if (t && t.accent) $('cfg-obs-custom-accent').value = (tk === 'same' && state.settings.theme === 'custom' && /^#[0-9a-fA-F]{6}$/.test(state.settings.customAccent || '')) ? state.settings.customAccent : t.accent; }
        $('cfg-obs-custom-text').disabled = $('cfg-obs-custom-text-auto').checked;
        $('cfg-obs-card-color').disabled = $('cfg-obs-card-color-auto').checked;
        $('lbl-panel-bg-dim').textContent = Math.round($('cfg-panel-bg-dim').value * 100) + '%';
        $('lbl-obs-bg-dim').textContent = Math.round($('cfg-obs-bg-dim').value * 100) + '%';
    }

    // Vista previa en vivo mientras se cambian los controles
    function previewLook() {
        updateLookFormState();
        lookDraft = readLookForm();
        applyLook();
    }

    // Imágenes y sonidos elegidos en Opciones: se guardan al toque (son grandes), pero se recuerda el anterior
    // para devolverlo si salís sin guardar (antes quedaba el nuevo aunque dijeras "Salir sin guardar")
    var mediaDraft = {};
    function draftPut(key, blob) {
        if (!mediaDraft) mediaDraft = {};
        const before = (key in mediaDraft) ? Promise.resolve() : SDStore.get(key).then(prev => { if (!(key in mediaDraft)) mediaDraft[key] = prev || null; });
        return before.then(() => SDStore.put(key, blob));
    }
    function restoreMediaDraft() {
        if (!mediaDraft) mediaDraft = {};
        const keys = Object.keys(mediaDraft);
        if (!keys.length || !window.SDStore) { mediaDraft = {}; return null; }
        const d = mediaDraft; mediaDraft = {};
        return Promise.all(keys.map(k => (d[k] ? SDStore.put(k, d[k]) : SDStore.del(k)).catch(() => {})));
    }

    function pickBackground(fileInput, key, nameEl, typeSel) {
        const f = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (!f) return;
        if (!/^image\//.test(f.type)) { showToast('Elegí una imagen (JPG, PNG, WEBP o GIF)', 'warning'); return; }
        if (f.size > MAX_BG_BYTES) { showToast('La imagen pesa ' + (f.size / 1048576).toFixed(1) + ' MB. El máximo es 8 MB.', 'warning'); return; }
        draftPut(key, f).then(() => {
            nameEl.textContent = f.name;
            nameEl.dataset.ver = Date.now();
            typeSel.value = 'image';
            setSettingsDirty(true);
            previewLook();
        }).catch(() => showToast('No se pudo guardar la imagen', 'warning'));
    }

    function updateSoundForm() {
        const pc = $('cfg-sound-choice').value === 'pc';
        $('sound-file-row').classList.toggle('hidden', !pc);
        $('sound-file-hint').classList.toggle('hidden', !pc);
        $('cfg-sound-maxsecs-row').classList.toggle('hidden', !pc);
        $('lbl-sound-volume').textContent = Math.round($('cfg-sound-volume').value * 100) + '%';
        const bigOn = $('cfg-big-sound-enabled').checked;
        $('big-sound-picker').classList.toggle('hidden', !bigOn);
        const bpc = $('cfg-big-sound-choice').value === 'pc';
        $('big-sound-file-row').classList.toggle('hidden', !bpc);
        $('cfg-big-sound-maxsecs-row').classList.toggle('hidden', !bpc);
        $('lbl-big-sound-volume').textContent = Math.round($('cfg-big-sound-volume').value * 100) + '%';
    }
    // Un selector de sonido (el normal o el especial): opciones, probar y archivo de la PC
    function wireSoundPicker(o) {
        const test = () => playSoundChoice($(o.choice).value, o.tier, $(o.volume).value, parseInt($(o.name).dataset.ver) || 0, o.key, $(o.maxsecs).value);
        $(o.choice).addEventListener('change', () => {
            updateSoundForm();
            if ($(o.choice).value !== 'pc' || $(o.name).dataset.file) test();
        });
        $(o.volume).addEventListener('input', updateSoundForm);
        $(o.maxsecs).addEventListener('change', () => { if ($(o.name).dataset.file) test(); });
        $(o.testBtn).addEventListener('click', test);
        $(o.pickBtn).addEventListener('click', () => $(o.file).click());
        $(o.file).addEventListener('change', () => {
            const f = $(o.file).files && $(o.file).files[0];
            $(o.file).value = '';
            if (!f) return;
            if (!/^audio\//.test(f.type) && !/\.(wav|mp3|ogg)$/i.test(f.name)) { showToast('Elegí un archivo de sonido (WAV, MP3 u OGG)', 'warning'); return; }
            if (f.size > 3 * 1024 * 1024) { showToast('El sonido pesa más de 3 MB', 'warning'); return; }
            draftPut(o.key, f).then(() => {
                $(o.name).textContent = f.name; $(o.name).dataset.file = f.name;
                $(o.name).dataset.ver = Date.now();
                $(o.choice).value = 'pc';
                updateSoundForm();
                setSettingsDirty(true);
                test();
            }).catch(() => showToast('No se pudo guardar el sonido', 'warning'));
        });
    }
    function initSoundPicker() {
        wireSoundPicker({ key: 'alertSound', tier: 'tier-green', choice: 'cfg-sound-choice', volume: 'cfg-sound-volume', maxsecs: 'cfg-sound-maxsecs',
            name: 'sound-file-name', testBtn: 'btn-test-sound', pickBtn: 'btn-pick-sound', file: 'sound-file' });
        wireSoundPicker({ key: 'alertSoundBig', tier: 'tier-red', choice: 'cfg-big-sound-choice', volume: 'cfg-big-sound-volume', maxsecs: 'cfg-big-sound-maxsecs',
            name: 'big-sound-file-name', testBtn: 'btn-test-big-sound', pickBtn: 'btn-pick-big-sound', file: 'big-sound-file' });
        $('cfg-big-sound-enabled').addEventListener('change', updateSoundForm);
    }

    function initLook() {
        initSoundPicker();
        applyLook();
        const ids = ['cfg-color-ceneka', 'cfg-color-youtube', 'cfg-color-twitch', 'cfg-color-kick',
            'cfg-panel-bg-type', 'cfg-panel-bg-color', 'cfg-panel-bg-dim',
            'cfg-obs-theme', 'cfg-obs-custom-accent', 'cfg-obs-custom-text', 'cfg-obs-custom-text-auto', 'cfg-obs-card-color', 'cfg-obs-card-color-auto', 'cfg-obs-bg-type', 'cfg-obs-bg-color', 'cfg-obs-bg-fit', 'cfg-obs-bg-dim', 'cfg-obs-chroma'];
        ids.forEach(id => { const el = $(id); if (el) { el.addEventListener('input', previewLook); el.addEventListener('change', previewLook); } });
        $('btn-reset-platform-colors').addEventListener('click', () => {
            PLATFORM_KEYS.forEach(k => { $('cfg-color-' + k).value = PLATFORM_COLOR_DEFAULTS[k]; });
            setSettingsDirty(true);
            previewLook();
        });
        $('cfg-obs-accent-auto').addEventListener('change', () => {
            const ts = $('cfg-obs-theme');
            if ($('cfg-obs-accent-auto').checked) {
                const fx = $('cfg-obs-bg-fx').value, tk = FX_THEME[fx];
                ts.value = tk && THEMES[tk] ? tk : (ts.dataset.prev && ts.dataset.prev !== 'custom' ? ts.dataset.prev : 'same');
            } else { if (ts.value !== 'custom') ts.dataset.prev = ts.value; ts.value = 'custom'; }
            ts.dispatchEvent(new Event('change', { bubbles: true }));
        });
        $('btn-panel-bg-pick').addEventListener('click', () => $('panel-bg-file').click());
        $('btn-obs-bg-pick').addEventListener('click', () => $('obs-bg-file').click());
        $('panel-bg-file').addEventListener('change', () => pickBackground($('panel-bg-file'), 'panelBg', $('panel-bg-name'), $('cfg-panel-bg-type')));
        $('obs-bg-file').addEventListener('change', () => pickBackground($('obs-bg-file'), 'obsBg', $('obs-bg-name'), $('cfg-obs-bg-type')));
    }

    // ---- Cómo llevar las donaciones a OBS: tres tarjetas y una ventanita con los pasos de cada una ----
    const OBS_WAY_TITLES = { link: 'Link (recomendado)', window: 'Captura de ventana', auto: 'Automático con OBS' };
    function openObsWay(way) {
        if (!OBS_WAY_TITLES[way]) return;
        $('obsway-title-text').textContent = OBS_WAY_TITLES[way];
        document.querySelectorAll('#modal-obsway [data-way-pane]').forEach(p => p.classList.toggle('hidden', p.dataset.wayPane !== way));
        $('modal-obsway').classList.remove('hidden');
    }
    function closeObsWay() { $('modal-obsway').classList.add('hidden'); }
    function initObsWays() {
        document.querySelector('.obs-ways').addEventListener('click', (e) => {
            const b = e.target.closest('[data-way]');
            if (b) openObsWay(b.dataset.way);
        });
        $('btn-close-obsway').addEventListener('click', closeObsWay);
        $('btn-obsway-ok').addEventListener('click', closeObsWay);
        $('modal-obsway').addEventListener('click', (e) => { if (e.target === $('modal-obsway')) closeObsWay(); });
        $('modal-obsway').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeObsWay(); } });
        $('btn-way-open-obs').addEventListener('click', () => {
            // Eligió la ventana aparte: el botón queda a mano en la barra
            if (state.settings.obsWinBtn !== true) { state.settings.obsWinBtn = true; persistSettings(); paintObsWinBtn(); }
            els.btnOpenOverlay.click();
        });
        $('btn-way-chroma').addEventListener('click', () => {
            const t = $('cfg-obs-bg-type');
            t.value = 'chroma';
            t.dispatchEvent(new Event('change', { bubbles: true }));
            setSettingsDirty(true);
            showToast('Listo: la ventana Modo OBS ahora tiene fondo magenta para recortar. Acordate de tocar "Guardar cambios".', 'success');
        });
    }
    initObsWays();

    var themeDraft = null;
    function initThemePicker() {
        $('theme-picker').addEventListener('click', (e) => {
            if (e.target.closest('[data-anim-open]')) { openAnimPicker(); return; }
            const b = e.target.closest('[data-theme-key]');
            if (!b) return;
            themeDraft = b.dataset.themeKey;
            renderThemePicker(themeDraft);
            $('custom-accent-row').classList.toggle('hidden', themeDraft !== 'custom');
            setSettingsDirty(true);
            applyTheme(themeDraft, $('cfg-custom-accent').value, customTextValue()); // vista previa
        });
        $('anim-grid').addEventListener('click', (e) => {
            const b = e.target.closest('[data-theme-key]');
            if (!b) return;
            themeDraft = b.dataset.themeKey;
            $('custom-accent-row').classList.add('hidden');
            setSettingsDirty(true);
            applyTheme(themeDraft); // se ve en vivo en el panel
            renderAnimGrid();
        });
        $('btn-anim-ok').addEventListener('click', () => closeAnimPicker(true));
        $('btn-anim-cancel').addEventListener('click', () => closeAnimPicker(false));
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('anim-picker').classList.contains('hidden')) { e.stopPropagation(); closeAnimPicker(false); } }, true);
        const previewCustom = () => {
            $('lbl-custom-accent').textContent = $('cfg-custom-accent').value.toUpperCase();
            $('cfg-custom-text').disabled = $('cfg-custom-text-auto').checked;
            if (themeDraft === 'custom' || (!themeDraft && state.settings.theme === 'custom')) {
                setSettingsDirty(true);
                renderThemePicker('custom');
                applyTheme('custom', $('cfg-custom-accent').value, customTextValue());
            }
        };
        ['cfg-custom-accent', 'cfg-custom-text'].forEach(id => $(id).addEventListener('input', previewCustom));
        $('cfg-custom-text-auto').addEventListener('change', previewCustom);
    }

    // ==========================================================================
    // TAMAÑO DEL TEXTO (panel y ventana de OBS)
    // ==========================================================================
    function applyTextScales(panelScale, obsScale, amountScale, panelHead, obsHead) {
        const ps = clampNum(panelScale ?? state.settings.panelTextScale, 0.7, 2.5, 1);
        const os = clampNum(obsScale ?? state.settings.obsTextScale, 0.7, 2.5, 1);
        document.documentElement.style.setProperty('--panel-scale', ps);
        document.documentElement.style.setProperty('--panel-head-scale', clampNum(panelHead ?? state.settings.panelHeadScale, 0.6, 1.4, 0.85));
        lastObsHead = clampNum(obsHead ?? state.settings.obsHeadScale, 0.5, 1.4, 0.75);
        lastObsScale = os;
        lastObsAmount = clampNum(amountScale ?? state.settings.obsAmountScale, 0.5, 1.6, 0.8);
        sendObsStyle();
    }

    var lastObsScale = 1, lastObsAmount = 0.8, lastObsHead = 0.75;
    var obsLayoutDraft = null; // vista previa sin guardar de "qué se ve y dónde"
    var obsPStyleDraft = null;
    var obsDesignDraft = null; // diseño elegido sin guardar (se ve en vivo en OBS y en la vista previa)
    var cardAlphaDraft = null;

    // ---- Diseños de las donaciones en OBS ----
    const OBS_DESIGNS = [
        { k: 'tarjeta', label: 'Tarjeta', icon: 'fa-id-card', desc: 'La de siempre: foto, nick, monto y mensaje' },
        { k: 'barra', label: 'Barra', icon: 'fa-grip-lines', desc: 'Monto grande a la izquierda, ancha y baja' },
        { k: 'burbuja', label: 'Burbuja', icon: 'fa-comment', desc: 'Globo de chat con la foto al costado' },
        { k: 'neon', label: 'Neón', icon: 'fa-bolt', desc: 'Esquinas cortadas y brillo, estilo gamer' },
        { k: 'cristal', label: 'Cristal', icon: 'fa-gem', desc: 'Vidrio translúcido, redondeado y suave' },
        { k: 'ticket', label: 'Ticket', icon: 'fa-receipt', desc: 'Comprobante de papel con borde troquelado' },
        { k: 'subtitulo', label: 'Subtítulo', icon: 'fa-closed-captioning', desc: 'Sin tarjeta: solo texto con sombra' },
        { k: 'franja', label: 'Franja', icon: 'fa-tv', desc: 'Zócalo de noticiero con el nick en una franja' },
        { k: 'pixel', label: 'Pixel', icon: 'fa-gamepad', desc: 'Retro de 8 bits: bordes pixelados y monto en bloque' },
        { k: 'hud', label: 'HUD', icon: 'fa-crosshairs', desc: 'Pantalla de nave: esquinas marcadas y líneas de escaneo' },
        { k: 'zocalo', label: 'Zócalo', icon: 'fa-newspaper', desc: 'De noticiero: nick en etiqueta, mensaje en banda y monto en placa dorada' },
        { k: 'sticker', label: 'Calcomanía', icon: 'fa-note-sticky', desc: 'Sticker con borde blanco y la esquina despegada' },
        { k: 'postit', label: 'Nota', icon: 'fa-thumbtack', desc: 'Papelito pegado con cinta, con la punta levantada' },
        { k: 'pastel', label: 'Pastel', icon: 'fa-ice-cream', desc: 'Suave y redondeado, en tonos claros' },
        { k: 'mono', label: 'Blanco y negro', icon: 'fa-circle-half-stroke', desc: 'Sobrio: solo la plataforma lleva color' },
        { k: 'glitch', label: 'Glitch', icon: 'fa-bug', desc: 'Ciberpunk con aberración de color y barrido' },
        { k: 'holo', label: 'Holográfico', icon: 'fa-gem', desc: 'Borde tornasolado y un brillo que cruza' },
        { k: 'comic', label: 'Cómic', icon: 'fa-comment-dots', desc: 'Viñeta blanca con borde grueso y puntos de imprenta' },
        { k: 'capsula', label: 'Cápsula', icon: 'fa-capsules', desc: 'Mitad de color con el nombre, mitad blanca con el mensaje' },
        { k: 'lhda', label: 'LHDA', icon: 'fa-table-columns', desc: 'Monto grande a la izquierda y mensaje en letra grande: ideal para tarjetas anchas' }
    ];
    function currentDesign() { return obsDesignDraft || state.settings.obsDesign || 'tarjeta'; }
    // Diseño del panel: uno propio o "igual que OBS"
    function applyPanelDesign(v, obsKey) {
        let k = v === 'same' ? (obsKey || state.settings.obsDesign) : v;
        if (!isDesignKey(k)) k = 'tarjeta';
        const cd = cdGet(k);
        const base = designBase(k);
        if (!ceOpen) {
            if (base === 'tarjeta') delete document.documentElement.dataset.pdesign;
            else document.documentElement.dataset.pdesign = base;
            panelCdProps = cd ? cd.p : null;
            applyCdTo(document.documentElement, panelCdProps);
        }
        try { applyPanelCard(lastPanelCardInput); } catch (e) {}
        return base;
    }

    // ==========================================================================
    // DISEÑOS PROPIOS (3.0): una copia de un diseño con letras, colores, borde y esquinas a gusto.
    // Sirven para el panel y para OBS. Se guardan en la configuración; el original no se toca.
    // ==========================================================================
    // Todas vienen dentro de la app (lib/fonts): se ven igual en cualquier PC y en OBS
    const CD_FONTS = [
        ['', 'La del diseño', ''],
        ['jakarta', 'Plus Jakarta Sans', "'Plus Jakarta Sans', sans-serif"],
        ['montserrat', 'Montserrat', "'SD Montserrat', sans-serif"],
        ['poppins', 'Poppins', "'SD Poppins', sans-serif"],
        ['rajdhani', 'Rajdhani', "'SD Rajdhani', sans-serif"],
        ['oswald', 'Oswald (angosta)', "'SD Oswald', sans-serif"],
        ['bebas', 'Bebas Neue (títulos)', "'SD Bebas Neue', sans-serif"],
        ['anton', 'Anton (impacto)', "'SD Anton', sans-serif"],
        ['archivo', 'Archivo Black (gruesa)', "'SD Archivo Black', sans-serif"],
        ['righteous', 'Righteous', "'SD Righteous', sans-serif"],
        ['orbitron', 'Orbitron (futurista)', "'SD Orbitron', sans-serif"],
        ['audiowide', 'Audiowide (gamer)', "'SD Audiowide', sans-serif"],
        ['pressstart', 'Press Start 2P (pixel)', "'SD Press Start 2P', monospace"],
        ['bangers', 'Bangers (cómic)', "'SD Bangers', cursive"],
        ['comicneue', 'Comic Neue', "'SD Comic Neue', cursive"],
        ['marker', 'Permanent Marker (fibrón)', "'SD Permanent Marker', cursive"],
        ['caveat', 'Caveat (a mano)', "'SD Caveat', cursive"],
        ['pacifico', 'Pacifico', "'SD Pacifico', cursive"],
        ['lobster', 'Lobster', "'SD Lobster', cursive"],
        ['playfair', 'Playfair Display (elegante)', "'SD Playfair Display', serif"],
        ['merriweather', 'Merriweather', "'SD Merriweather', serif"],
        ['lora', 'Lora', "'SD Lora', serif"],
        ['jetbrains', 'JetBrains Mono (código)', "'JetBrains Mono', monospace"]
    ];
    const CD_MAX = 30;
    let panelCdProps = null, ceOpen = false;
    const hex6 = v => /^#[0-9a-fA-F]{6}$/.test(v || '') ? v : '';
    function cdList() { return Array.isArray(state.settings.customDesigns) ? state.settings.customDesigns : []; }
    function cdGet(k) { return typeof k === 'string' && k.startsWith('c_') ? cdList().find(x => x.id === k) || null : null; }
    function isDesignKey(k) { return OBS_DESIGNS.some(d => d.k === k) || !!cdGet(k); }
    function designBase(k) { const c = cdGet(k); if (c) return c.base; return OBS_DESIGNS.some(d => d.k === k) ? k : 'tarjeta'; }
    function designInfo(k) {
        const c = cdGet(k);
        if (c) { const b = OBS_DESIGNS.find(d => d.k === c.base) || OBS_DESIGNS[0]; return { k, label: c.name, desc: 'Tuyo, basado en ' + b.label, custom: true }; }
        const d = OBS_DESIGNS.find(x => x.k === k) || OBS_DESIGNS[0];
        return { k: d.k, label: d.label, desc: d.desc };
    }
    function cleanCdProps(p) {
        p = p && typeof p === 'object' ? p : {};
        const font = v => CD_FONTS.some(f => f[0] === v) ? v : '';
        const int = (v, lo, hi) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= lo && n <= hi ? n : -1; };
        return { fn: font(p.fn), fm: font(p.fm), cn: hex6(p.cn), cm: hex6(p.cm), ca: hex6(p.ca), bg: hex6(p.bg), ba: int(p.ba, 0, 100),
            bc: hex6(p.bc), bw: int(p.bw, 0, 6), rd: int(p.rd, 0, 40), up: p.up === true, bold: p.bold === true,
            ns: (n => n >= 70 && n <= 160 ? n : 100)(int(p.ns, 70, 160)), ms: (n => n >= 70 && n <= 160 ? n : 100)(int(p.ms, 70, 160)) };
    }
    function cleanCustomDesigns(list) {
        const seen = new Set();
        return (Array.isArray(list) ? list : []).filter(x => x && typeof x.id === 'string' && /^c_[a-z0-9]{3,20}$/.test(x.id) && !seen.has(x.id) && seen.add(x.id))
            .map(x => ({ id: x.id, name: String(x.name || 'Mi diseño').replace(/[<>]/g, '').trim().slice(0, 40) || 'Mi diseño', base: OBS_DESIGNS.some(d => d.k === x.base) ? x.base : 'tarjeta', p: cleanCdProps(x.p) }))
            .slice(0, CD_MAX);
    }
    // Lo que tiene que saber OBS (la misma forma que entiende obs.js)
    function cdPayload(p) {
        if (!p) return null;
        const f = k => (CD_FONTS.find(x => x[0] === k) || CD_FONTS[0])[2];
        return { fn: f(p.fn), fm: f(p.fm), cn: p.cn, cm: p.cm, ca: p.ca, bc: p.bc, bw: p.bw, rd: p.rd, up: p.up, bold: p.bold, ns: p.ns || 100, ms: p.ms || 100 };
    }
    // Aplica las letras, colores, borde y esquinas sobre la página (clases + variables)
    function applyCdTo(el, p) {
        const q = cdPayload(p) || {};
        const set = (cls, on, vars) => { el.classList.toggle(cls, !!on); Object.entries(vars || {}).forEach(([k, v]) => { if (on) el.style.setProperty(k, v); else el.style.removeProperty(k); }); };
        set('cd-fn', !!q.fn, { '--cd-fn': q.fn });
        set('cd-fm', !!q.fm, { '--cd-fm': q.fm });
        set('cd-cn', !!q.cn, { '--cd-cn': q.cn });
        set('cd-cm', !!q.cm, { '--cd-cm': q.cm });
        set('cd-ca', !!q.ca, { '--cd-ca': q.ca });
        set('cd-bd', q.bw >= 0, { '--cd-bw': (q.bw || 0) + 'px', '--cd-bc': q.bc || 'currentColor' });
        set('cd-rd', q.rd >= 0, { '--cd-rd': (q.rd || 0) + 'px' });
        set('cd-up', !!q.up);
        set('cd-bold', !!q.bold);
        set('cd-ns', q.ns && q.ns !== 100, { '--cd-ns': String((q.ns || 100) / 100) });
        set('cd-ms', q.ms && q.ms !== 100, { '--cd-ms': String((q.ms || 100) / 100) });
    }

    // ---- Editor "Personalizar" ----
    let ce = null; // { id (si se edita uno propio), base, side }
    const CE_SAMPLE = { id: 'ce-sample', platform: 'youtube', nick: 'leandropaz1286', amount: 2500, currency: 'ARS', message: '¡Qué buen stream! Saludos desde Mendoza 👋', isRead: false, timestamp: Date.now() - 60000, tier: 'tier-2' };
    function ceDraftProps() {
        if (!ce) return null;
        const v = id => $(id).value, auto = id => $(id).checked;
        return cleanCdProps({
            fn: v('ce-fn'), fm: v('ce-fm'),
            cn: auto('ce-cn-auto') ? '' : v('ce-cn'), cm: auto('ce-cm-auto') ? '' : v('ce-cm'), ca: auto('ce-ca-auto') ? '' : v('ce-ca'),
            bg: auto('ce-bg-auto') ? '' : v('ce-bg'), ba: auto('ce-ba-auto') ? -1 : parseInt(v('ce-ba'), 10),
            bc: v('ce-bc'), bw: parseInt($('ce-bw').dataset.v, 10), rd: parseInt($('ce-rd').dataset.v, 10),
            up: $('ce-up').checked, bold: $('ce-bold').checked,
            ns: parseInt(v('ce-ns'), 10), ms: parseInt(v('ce-ms'), 10)
        });
    }
    function ceFill(p) {
        p = cleanCdProps(p);
        const fonts = CD_FONTS.map(f => `<option value="${f[0]}"${f[2] ? ` style="font-family:${f[2].replace(/"/g, '&quot;')}"` : ''}>${escapeHTML(f[1])}</option>`).join('');
        ['ce-fn', 'ce-fm'].forEach(id => { $(id).innerHTML = fonts; });
        $('ce-fn').value = p.fn; $('ce-fm').value = p.fm;
        const col = (id, v, def) => { $(id).value = v || def; $(id + '-auto').checked = !v; };
        col('ce-cn', p.cn, '#FFFFFF'); col('ce-cm', p.cm, '#E5E7EB'); col('ce-ca', p.ca, '#22C55E'); col('ce-bg', p.bg, '#14161F');
        $('ce-ba').value = p.ba >= 0 ? p.ba : 90; $('ce-ba-auto').checked = !(p.ba >= 0);
        $('ce-bc').value = p.bc || '#8B5CF6';
        segSet('ce-bw', String(p.bw), ['-1', '0', '1', '2', '3', '4'], '-1');
        segSet('ce-rd', String(p.rd), ['-1', '0', '8', '16', '28'], '-1');
        $('ce-up').checked = p.up; $('ce-bold').checked = p.bold;
        $('ce-ns').value = p.ns; $('ce-ms').value = p.ms;
        ceSyncUi();
    }
    function ceSyncUi() {
        ['ce-cn', 'ce-cm', 'ce-ca', 'ce-bg'].forEach(id => $(id).disabled = $(id + '-auto').checked);
        $('ce-ba').disabled = $('ce-ba-auto').checked;
        $('lbl-ce-ba').textContent = $('ce-ba-auto').checked ? 'Auto' : $('ce-ba').value + '%';
        $('lbl-ce-ns').textContent = $('ce-ns').value + '%'; $('lbl-ce-ms').textContent = $('ce-ms').value + '%';
        $('ce-bc').disabled = $('ce-bw').dataset.v === '-1' || $('ce-bw').dataset.v === '0';
        const fixed = PANEL_FIXED_COLORS.includes($('ce-base').value);
        $('ce-fixed-note').classList.toggle('hidden', !fixed);
    }
    function ceRender() {
        if (!ce) return;
        ceSyncUi();
        const base = $('ce-base').value, p = ceDraftProps();
        // Panel: se ve con la misma página (el diseño elegido queda puesto mientras editás)
        if (base === 'tarjeta') delete document.documentElement.dataset.pdesign; else document.documentElement.dataset.pdesign = base;
        applyCdTo(document.documentElement, p);
        try { applyPanelCard(lastPanelCardInput); } catch (e) {}
        try { $('ce-panel').innerHTML = createCardHTML(Object.assign({}, CE_SAMPLE, { formattedAmount: formatMoney(2500, localCurrency()) })); } catch (e) {}
        // OBS: la misma página de OBS en chiquito
        const f = $('ce-obs');
        if (f && f.contentWindow && lastObsStylePayload) {
            const q = cdPayload(p);
            const payload = Object.assign({}, lastObsStylePayload, { design: base, cd: q, cardColor: p.bg || lastObsStylePayload.cardColor, cardAlpha: p.ba >= 0 ? p.ba / 100 : lastObsStylePayload.cardAlpha, filterBar: false, platforms: null, ts: Date.now() });
            try {
                f.contentWindow.postMessage({ type: 'STYLE_UPDATE', data: payload }, '*');
                f.contentWindow.postMessage({ type: 'PREVIEW_SHOW', data: Object.assign({}, CE_SAMPLE, { id: 'ce' + Date.now(), formattedAmount: formatMoney(2500, localCurrency()), obsHideMessage: false, obsDuration: 0 }) }, '*');
            } catch (e) {}
        }
        ceFitObs();
    }
    let ceObsH = 160;
    function ceFitObs() {
        const wrap = $('ce-obs-wrap'), f = $('ce-obs');
        if (!wrap || !f || !wrap.clientWidth) return;
        const PW = 600, k = Math.min(1.4, wrap.clientWidth / PW);
        f.style.width = PW + 'px'; f.style.height = ceObsH + 'px'; f.style.transform = 'scale(' + k + ')';
        wrap.style.height = Math.round(ceObsH * k) + 'px';
    }
    window.addEventListener('message', (e) => {
        const f = $('ce-obs');
        if (!f || e.source !== f.contentWindow || !e.data || e.data.type !== 'SD_PREVIEW_H') return;
        const h = parseInt(e.data.h, 10);
        if (h > 40 && h < 900) { ceObsH = h; ceFitObs(); }
    });
    function ceSetView(v) {
        ce.view = v === 'obs' ? 'obs' : 'panel';
        document.querySelectorAll('#modal-cardedit .ce-tab').forEach(b => b.classList.toggle('active', b.dataset.v === ce.view));
        $('ce-panel').classList.toggle('hidden', ce.view !== 'panel');
        $('ce-obs-wrap').classList.toggle('hidden', ce.view !== 'obs');
        setTimeout(ceRender, 30);
    }
    function openCardEditor() {
        // Qué diseño se está viendo en la vista previa de Diseño (panel u OBS)
        const side = previewView() === 'obs' ? 'obs' : 'panel';
        let k = side === 'obs' ? currentDesign() : ($('cfg-panel-design').value === 'same' ? currentDesign() : $('cfg-panel-design').value);
        if (!isDesignKey(k)) k = 'tarjeta';
        const cd = cdGet(k);
        ce = { id: cd ? cd.id : null, side, view: side };
        ceOpen = true;
        $('ce-base').innerHTML = OBS_DESIGNS.map(d => `<option value="${d.k}">${escapeHTML(d.label)}</option>`).join('');
        $('ce-base').value = designBase(k);
        $('ce-name').value = cd ? cd.name : (designInfo(designBase(k)).label + ' (mío)');
        ceFill(cd ? cd.p : {});
        $('ce-use-panel').checked = side === 'panel' || $('cfg-panel-design').value === 'same';
        $('ce-use-obs').checked = side === 'obs' || $('cfg-panel-design').value === 'same';
        $('btn-ce-save').classList.toggle('hidden', !cd);
        $('btn-ce-delete').classList.toggle('hidden', !cd);
        $('ce-title-txt').textContent = cd ? 'Editar "' + cd.name + '"' : 'Personalizar ' + designInfo(designBase(k)).label;
        $('modal-cardedit').classList.remove('hidden');
        const f = $('ce-obs');
        if (!f.dataset.loaded) { f.dataset.loaded = '1'; f.src = 'obs.html#preview=1'; f.addEventListener('load', () => setTimeout(ceRender, 150)); }
        ceSetView(side);
        setTimeout(() => { try { $('ce-name').focus(); $('ce-name').select(); } catch (e) {} }, 60);
    }
    function closeCardEditor() {
        $('modal-cardedit').classList.add('hidden');
        ce = null; ceOpen = false;
        applyPanelDesign($('cfg-panel-design').value, currentDesign()); // vuelve a lo que estaba
        renderPanelPreview();
    }
    function cdApplyUse(id, usePanel, useObs) {
        const st = state.settings;
        const pv = usePanel ? id : $('cfg-panel-design').value;
        if (usePanel) st.panelDesign = id;
        if (useObs) { st.obsDesign = id; obsDesignDraft = null; }
        persistSettings();
        if (dzPage) { delete dzPage['cfg-panel-design']; delete dzPage['cfg-obs-design']; } // el carrusel va a donde está el elegido
        renderPanelDesignSelect(pv);
        renderDesignPicker();
        try { fillFeatForm(st); } catch (e) {}
        applyPanelDesign($('cfg-panel-design').value, currentDesign());
        sendObsStyle();
        renderPanelPreview(); setTimeout(refreshDesignPreview, 50);
    }
    function ceSave(asNew) {
        if (!ce) return;
        const st = state.settings;
        const name = String($('ce-name').value || '').replace(/[<>]/g, '').trim().slice(0, 40) || 'Mi diseño';
        const entry = { name, base: $('ce-base').value, p: ceDraftProps() };
        let id = ce.id;
        if (asNew || !id) {
            if (cdList().length >= CD_MAX) { showToast(`Llegaste al máximo de ${CD_MAX} diseños propios. Eliminá alguno para hacer otro.`, 'warning'); return; }
            id = 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
            st.customDesigns = cleanCustomDesigns(cdList().concat([Object.assign({ id }, entry)]));
        } else {
            st.customDesigns = cleanCustomDesigns(cdList().map(x => x.id === id ? Object.assign({ id }, entry) : x));
        }
        const up = $('ce-use-panel').checked, uo = $('ce-use-obs').checked;
        closeCardEditor();
        cdApplyUse(id, up, uo);
        showToast(asNew || !ce ? `Listo: "${name}" quedó guardado en tus diseños` : `Cambios guardados en "${name}"`, 'success');
    }
    async function cdDelete(id) {
        const c = cdGet(id); if (!c) return;
        const ok = await askConfirm(`¿Eliminar el diseño "${c.name}"?\n\nDonde lo estés usando vuelve a "${designInfo(c.base).label}", el diseño en el que se basaba.`, { ok: 'Eliminar', danger: true });
        if (!ok) return;
        const st = state.settings;
        st.customDesigns = cdList().filter(x => x.id !== id);
        if (st.panelDesign === id) st.panelDesign = c.base;
        if (st.obsDesign === id) st.obsDesign = c.base;
        if (obsDesignDraft === id) obsDesignDraft = null;
        if (st.featDesign === id) st.featDesign = c.base;
        if ($('cfg-panel-design').value === id) $('cfg-panel-design').value = c.base;
        if (ce) closeCardEditor();
        persistSettings();
        cdApplyUse(null, false, false);
        showToast(`Se eliminó "${c.name}"`, 'info');
    }
    (function initCardEditor() {
        const m = $('modal-cardedit'); if (!m) return;
        $('btn-customize-design').addEventListener('click', (e) => { e.stopPropagation(); openCardEditor(); });
        m.addEventListener('input', () => ceRender());
        m.addEventListener('change', () => ceRender());
        m.addEventListener('click', (e) => {
            const sb = e.target.closest('.seg button');
            if (sb && m.contains(sb)) setTimeout(ceRender, 0);
            const tab = e.target.closest('.ce-tab'); if (tab) ceSetView(tab.dataset.v);
            if (e.target === m) closeCardEditor();
        });
        $('btn-ce-close').addEventListener('click', closeCardEditor);
        $('btn-ce-cancel').addEventListener('click', closeCardEditor);
        $('btn-ce-new').addEventListener('click', () => ceSave(true));
        $('btn-ce-save').addEventListener('click', () => ceSave(false));
        $('btn-ce-delete').addEventListener('click', () => { if (ce && ce.id) cdDelete(ce.id); });
        $('btn-ce-reset').addEventListener('click', () => { ceFill({}); ceRender(); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ce && !document.querySelector('.sd-confirm-overlay')) { e.stopPropagation(); closeCardEditor(); } }, true);
        window.addEventListener('resize', () => { if (ce) ceFitObs(); });
    })();
    // ---- Selector visual de diseños: tarjetitas con un dibujo de cada diseño, de a 5 y con flechas ----
    function dzItems(selId) {
        const list = OBS_DESIGNS.map(d => ({ k: d.k, label: d.label, desc: d.desc })).concat(cdList().map(c => designInfo(c.id)));
        if (selId === 'cfg-panel-design') list.unshift({ k: 'same', label: 'Igual que OBS', desc: 'Usa el mismo diseño que elijas para OBS' });
        return list;
    }
    function dzMini(k) {
        if (cdGet(k)) return dzMini(designBase(k)).replace('<span class="dzm ', '<span class="dzm dzm-mine ');
        return `<span class="dzm dzm-${k}"><i class="dzm-av"></i><i class="dzm-nick"></i><i class="dzm-amt"></i><i class="dzm-msg"></i></span>`;
    }
    var dzPage;
    function renderDzCarousel(box) {
        dzPage = dzPage || {};
        const sel = $(box.dataset.for);
        if (!sel) return;
        const items = dzItems(sel.id);
        const per = Math.max(2, Math.min(5, Math.floor((box.clientWidth || 800) / 150)));
        const pages = Math.ceil(items.length / per);
        const curIdx = Math.max(0, items.findIndex(x => x.k === sel.value));
        if (dzPage[sel.id] === undefined) dzPage[sel.id] = Math.floor(curIdx / per);
        let pg = Math.min(pages - 1, Math.max(0, dzPage[sel.id]));
        dzPage[sel.id] = pg;
        const view = items.slice(pg * per, pg * per + per);
        box.innerHTML = `<button type="button" class="dz-nav" data-dir="-1" ${pg === 0 ? 'disabled' : ''} aria-label="Anteriores"><i class="fa-solid fa-chevron-left"></i></button>
            <div class="dz-tiles" style="grid-template-columns:repeat(${per},minmax(0,1fr))">${view.map(d => `<button type="button" class="dz-tile ${d.k === sel.value ? 'active' : ''}" data-k="${d.k}" title="${escapeHTML(d.desc)}">${dzMini(d.k)}<strong>${d.custom ? '<i class="fa-solid fa-pen-nib dz-mine-ico"></i> ' : ''}${escapeHTML(d.label)}</strong><small>${escapeHTML(d.desc)}</small>${d.custom ? `<span class="dz-del" data-cd-del="${d.k}" role="button" tabindex="0" title="Eliminar este diseño" aria-label="Eliminar este diseño"><i class="fa-solid fa-trash-can"></i></span>` : ''}</button>`).join('')}</div>
            <button type="button" class="dz-nav" data-dir="1" ${pg >= pages - 1 ? 'disabled' : ''} aria-label="Siguientes"><i class="fa-solid fa-chevron-right"></i></button>
            <div class="dz-dots">${Array.from({ length: pages }, (_, i) => `<i class="${i === pg ? 'on' : ''}" data-pg="${i}"></i>`).join('')}</div>`;
    }
    function syncDzCarousels() { document.querySelectorAll('.dz-carousel').forEach(renderDzCarousel); }
    document.querySelectorAll('.dz-carousel').forEach(box => box.addEventListener('click', (e) => {
        const sel = $(box.dataset.for);
        const del = e.target.closest('[data-cd-del]');
        if (del) { e.stopPropagation(); cdDelete(del.dataset.cdDel); return; }
        const nav = e.target.closest('.dz-nav'), dot = e.target.closest('[data-pg]'), tile = e.target.closest('.dz-tile');
        if (nav && !nav.disabled) { dzPage[sel.id] += parseInt(nav.dataset.dir, 10); renderDzCarousel(box); }
        else if (dot) { dzPage[sel.id] = parseInt(dot.dataset.pg, 10); renderDzCarousel(box); }
        else if (tile) { sel.value = tile.dataset.k; sel.dispatchEvent(new Event('change', { bubbles: true })); renderDzCarousel(box); }
    }));
    window.addEventListener('resize', () => { if (!els.modalSettings.classList.contains('hidden')) syncDzCarousels(); });
    function renderPanelDesignSelect(v) {
        const sel = $('cfg-panel-design');
        if (!sel) return;
        sel.innerHTML = '<option value="same">Igual que OBS</option>' + dzItems('').map(d => `<option value="${d.k}">${escapeHTML(d.label)}</option>`).join('');
        sel.value = v === 'same' || isDesignKey(v) ? v : 'tarjeta';
        const k = sel.value === 'same' ? currentDesign() : sel.value;
        const d = designInfo(k);
        $('pdesign-desc').textContent = (sel.value === 'same' ? 'Ahora: ' + d.label + '. ' : '') + d.desc;
        const box = document.querySelector('.dz-carousel[data-for="cfg-panel-design"]'); if (box) renderDzCarousel(box);
    }
    state.settings.customDesigns = cleanCustomDesigns(state.settings.customDesigns);
    applyPanelDesign(state.settings.panelDesign);

    // ---- Colores de la tarjeta en el panel (fondo, letras y cuánto tapa) ----
    function panelCardForm() {
        return {
            color: $('cfg-panel-card-color-auto').checked ? '' : $('cfg-panel-card-color').value,
            text: $('cfg-panel-card-text-auto').checked ? '' : $('cfg-panel-card-text').value,
            alpha: $('cfg-panel-card-auto').checked ? -1 : parseInt($('cfg-panel-card-alpha').value, 10)
        };
    }
    // Diseños con colores propios fijos (papel, negro, holográfico…): no usan el color de tarjeta elegido a mano,
    // así que tampoco se cambia el color de la letra (si no, quedaría letra oscura sobre tarjeta negra, o al revés)
    const PANEL_FIXED_COLORS = ['postit', 'pastel', 'mono', 'glitch', 'comic', 'capsula', 'holo'];
    var lastPanelCardInput = null;
    function applyPanelCard(c) {
        lastPanelCardInput = c || null;
        c = c || { color: state.settings.panelCardColor, text: state.settings.panelCardText, alpha: state.settings.panelCardAlpha };
        const pc = ceOpen ? ceDraftProps() : panelCdProps;
        if (pc && (pc.bg || pc.ba >= 0)) c = Object.assign({}, c, pc.bg ? { color: pc.bg } : {}, pc.ba >= 0 ? { alpha: pc.ba } : {});
        const r = document.documentElement;
        if (PANEL_FIXED_COLORS.includes(r.dataset.pdesign)) {
            ['pcard-bg', 'pcard-light', 'pcard-text'].forEach(x => r.classList.remove(x));
            r.style.removeProperty('--pcard-bg'); r.style.removeProperty('--pcard-text');
            return;
        }
        const hexOk = v => /^#[0-9a-fA-F]{6}$/.test(v || '');
        const a = Number(c.alpha);
        const custom = hexOk(c.color) || (a >= 0 && a <= 100);
        r.classList.toggle('pcard-bg', custom);
        if (custom) {
            const rgb = hexOk(c.color) ? hexToRgb(c.color).join(', ') : (lastPanelCard ? lastPanelCard.rgb : '30, 36, 50');
            const al = a >= 0 && a <= 100 ? a / 100 : (lastPanelCard ? lastPanelCard.alpha : 0.92);
            r.style.setProperty('--pcard-bg', `rgba(${rgb}, ${al})`);
            // Tarjeta clara: los links y detalles en colores oscuros (si no, el celeste no se ve)
            const [cr, cg, cb] = rgb.split(',').map(Number);
            // En Zócalo el color propio solo pinta la franja del mensaje (el resto va sobre el fondo del panel)
            r.classList.toggle('pcard-light', r.dataset.pdesign !== 'zocalo' && al >= 0.5 && (0.299 * cr + 0.587 * cg + 0.114 * cb) > 165);
            r.dataset.pcardInk = al >= 0.5 && (0.299 * cr + 0.587 * cg + 0.114 * cb) > 165 ? 'dark' : 'light';
        } else { r.style.removeProperty('--pcard-bg'); r.classList.remove('pcard-light'); delete r.dataset.pcardInk; }
        // Color de letra: el elegido, o si es automático y la tarjeta tiene un color propio, oscuro o claro según el fondo
        let ink = hexOk(c.text) ? c.text : null;
        if (!ink && custom) ink = r.dataset.pcardInk === 'dark' ? '#1F2937' : '#F3F4F6';
        // Zócalo usa el color de letra solo en la franja del mensaje (la variable), no en el nick ni en el resto
        r.classList.toggle('pcard-text', !!ink && r.dataset.pdesign !== 'zocalo');
        if (ink) r.style.setProperty('--pcard-text', ink); else r.style.removeProperty('--pcard-text');
    }
    function fillPanelCardForm() {
        const st = state.settings, hexOk = v => /^#[0-9a-fA-F]{6}$/.test(v || '');
        $('cfg-panel-card-color-auto').checked = !hexOk(st.panelCardColor);
        $('cfg-panel-card-color').value = hexOk(st.panelCardColor) ? st.panelCardColor : '#14161F';
        $('cfg-panel-card-text-auto').checked = !hexOk(st.panelCardText);
        $('cfg-panel-card-text').value = hexOk(st.panelCardText) ? st.panelCardText : '#F3F4F6';
        const a = Number(st.panelCardAlpha), auto = !(a >= 0 && a <= 100);
        $('cfg-panel-card-auto').checked = auto;
        $('cfg-panel-card-alpha').value = auto ? 90 : a;
        syncPanelCardUi();
    }
    function syncPanelCardUi() {
        $('cfg-panel-card-color').disabled = $('cfg-panel-card-color-auto').checked;
        $('cfg-panel-card-text').disabled = $('cfg-panel-card-text-auto').checked;
        $('lbl-panel-card-alpha').textContent = $('cfg-panel-card-auto').checked ? 'Auto' : $('cfg-panel-card-alpha').value + '%';
    }
    ['cfg-panel-card-color', 'cfg-panel-card-color-auto', 'cfg-panel-card-text', 'cfg-panel-card-text-auto', 'cfg-panel-card-alpha', 'cfg-panel-card-auto'].forEach(id => {
        const ev = () => { syncPanelCardUi(); setSettingsDirty(true); applyPanelCard(panelCardForm()); };
        $(id).addEventListener('input', ev); $(id).addEventListener('change', ev);
    });

    // ---- Sección Diseño: pestañas Panel / OBS y su vista previa ----
    let dzSide = 'panel';
    try { const v = localStorage.getItem('sd_dz_side'); if (v === 'obs' || v === 'destacar') dzSide = v; } catch (e) {}
    // En "Destacar" la vista previa puede mostrarse como panel o como OBS
    let dzDestacarView = 'obs';
    function previewView() { return dzSide === 'destacar' ? dzDestacarView : dzSide; }
    // Lo que todavía no guardaste en Destacar (para verlo en vivo en la vista previa)
    function destacarDraft() {
        try { syncAmtDraft(); syncRanksDraft(); } catch (e) {}
        const ranks = cleanRanks(ranksDraft);
        const styles = cleanStyles(stylesDraft);
        return {
            fxEnabled: $('cfg-fx-enabled').checked, fxMin: Math.max(0, parseFloat($('cfg-fx-min').value) || 0), styles,
            fxStyle: styles.some(x => x.id === $('cfg-fx-style').value) ? $('cfg-fx-style').value : '',
            fxPanel: $('cfg-fx-panel').checked, fxObs: $('cfg-fx-obs').checked,
            amtColorsEnabled: $('cfg-amt-enabled').checked, amtColorsPanel: $('cfg-amt-panel').checked, amtColorsObs: $('cfg-amt-obs').checked,
            amtColors: cleanAmtColors(amtDraft),
            ranksEnabled: $('cfg-ranks-enabled').checked, ranksShowName: $('cfg-ranks-name').checked,
            ranksPanel: $('cfg-ranks-panel').checked, ranksObs: $('cfg-ranks-obs').checked,
            // El ejemplo grande lleva el primer rango, para que se vea cómo queda
            ranks: ranks.length ? [Object.assign({}, ranks[0], { mode: 'manual', users: 'Juan_Gamer' })].concat(ranks.slice(1)) : ranks
        };
    }
    function withDraftSettings(fn) {
        if (els.modalSettings.classList.contains('hidden')) return fn();
        const saved = state.settings;
        try { state.settings = Object.assign({}, saved, destacarDraft()); return fn(); }
        catch (e) { return fn(); }
        finally { state.settings = saved; rankCache.key = ''; }
    }
    function renderPanelPreview() {
        const box = $('panel-preview');
        if (!box || previewView() !== 'panel') return;
        const sample = { id: 'pv-panel', platform: 'youtube', nick: 'leandropaz1286', amount: 100, currency: 'ARS', formattedAmount: formatMoney(100, 'ARS'),
            message: '¡Qué buen stream! Saludos desde Mendoza 👋', isRead: false, timestamp: Date.now() - 60000, tier: 'tier-1' };
        const big = { id: 'pv-panel2', platform: 'kick', nick: 'Juan_Gamer', amount: 5000, currency: 'ARS', formattedAmount: formatMoney(5000, 'ARS'),
            message: 'Para el fernet del final 🍻 aguante el canal', isRead: false, timestamp: Date.now() - 30000, tier: 'tier-3' };
        try { box.innerHTML = withDraftSettings(() => createCardHTML(previewBig ? big : sample)); } catch (e) { box.innerHTML = ''; }
    }
    function setDzSide(side) {
        if (document.querySelector('.pv-zoom')) { document.querySelectorAll('.pv-zoom').forEach(x => x.classList.remove('pv-zoom')); $('panel-preview').style.zoom = ''; $('preview-zoom-back').classList.add('hidden'); }
        dzSide = ['panel', 'obs', 'destacar'].includes(side) ? side : 'panel';
        try { localStorage.setItem('sd_dz_side', dzSide); } catch (e) {}
        document.querySelectorAll('.dz-tab').forEach(b => b.classList.toggle('active', b.dataset.side === dzSide));
        document.querySelectorAll('.dz-side').forEach(d => d.classList.toggle('hidden', d.dataset.side !== dzSide));
        $('btn-preview-where').classList.toggle('hidden', dzSide !== 'destacar');
        $('btn-preview-where').innerHTML = dzDestacarView === 'obs' ? '<i class="fa-solid fa-display"></i> <span>Ver en el panel</span>' : '<i class="fa-solid fa-video"></i> <span>Ver en OBS</span>';
        const v = previewView();
        $('panel-preview').classList.toggle('hidden', v !== 'panel');
        document.querySelector('#obs-live-preview .design-preview-wrap').classList.toggle('dz-hide', v !== 'obs');
        if (v === 'panel') renderPanelPreview(); else setTimeout(refreshDesignPreview, 50);
        setTimeout(syncDzCarousels, 0);
    }
    $('btn-preview-where').addEventListener('click', () => { dzDestacarView = dzDestacarView === 'obs' ? 'panel' : 'obs'; setDzSide('destacar'); });
    // Cambios en Destacar: la vista previa se actualiza sola (un instante después de tocar)
    let destacarTimer = null;
    const destacarChanged = () => { clearTimeout(destacarTimer); destacarTimer = setTimeout(() => { if (dzSide === 'destacar') { if (previewView() === 'panel') renderPanelPreview(); else designPreviewSamples(); } }, 180); };
    ['input', 'change', 'click'].forEach(ev => document.querySelector('.dz-side[data-side="destacar"]').addEventListener(ev, destacarChanged));
    // Al cerrar el editor de estilos también
    document.getElementById('modal-styles') && new MutationObserver(destacarChanged).observe(document.getElementById('modal-styles'), { attributes: true, attributeFilter: ['class'] });
    document.querySelector('.dz-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-side]'); if (b) setDzSide(b.dataset.side); });
    // La vista previa del panel no abre nada al tocarla
    $('panel-preview').addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); previewZoom(!$('panel-preview').classList.contains('pv-zoom')); }, true);
    // "Copiar lo del panel": OBS usa el mismo tema, diseño y colores de tarjeta
    $('btn-dz-copy').addEventListener('click', () => {
        const pd = $('cfg-panel-design').value;
        const k = pd === 'same' ? currentDesign() : pd;
        $('cfg-obs-design').value = isDesignKey(k) ? k : 'tarjeta';
        $('cfg-obs-design').dispatchEvent(new Event('change', { bubbles: true }));
        $('cfg-obs-theme').value = 'same';
        const f = panelCardForm();
        $('cfg-obs-card-color-auto').checked = !f.color; if (f.color) $('cfg-obs-card-color').value = f.color;
        $('cfg-obs-custom-text-auto').checked = !f.text; if (f.text) $('cfg-obs-custom-text').value = f.text;
        $('cfg-obs-card-auto').checked = !(f.alpha >= 0); if (f.alpha >= 0) $('cfg-obs-card-alpha').value = f.alpha;
        ['cfg-obs-theme', 'cfg-obs-card-color-auto', 'cfg-obs-custom-text-auto'].forEach(id => $(id).dispatchEvent(new Event('change', { bubbles: true })));
        $('cfg-obs-card-auto').dispatchEvent(new Event('change', { bubbles: true }));
        showToast('Listo: OBS ahora usa el diseño, el tema y los colores del panel. Tocá "Guardar cambios".', 'success');
    });

    $('cfg-panel-design').addEventListener('change', () => {
        setSettingsDirty(true);
        renderPanelDesignSelect($('cfg-panel-design').value);
        applyPanelDesign($('cfg-panel-design').value, currentDesign()); // se ve al instante en el panel
        renderPanelPreview();
    });
    function renderDesignPicker() {
        const sel = $('cfg-obs-design');
        if (!sel) return;
        const cur = currentDesign();
        sel.innerHTML = dzItems('').map(d => `<option value="${d.k}">${escapeHTML(d.label)}</option>`).join('');
        sel.value = isDesignKey(cur) ? cur : 'tarjeta';
        const d = designInfo(sel.value);
        $('design-desc').textContent = d.desc;
        const box = document.querySelector('.dz-carousel[data-for="cfg-obs-design"]'); if (box) renderDzCarousel(box);
    }
    // Vista previa: la misma página de OBS dentro de Opciones, con dos donaciones de ejemplo
    let previewN = 0, previewBig = false;
    function designPreviewStyle(payload) {
        const f = $('design-preview');
        if (!f || !f.contentWindow) return;
        // En la vista previa se ven todas las plataformas, aunque no tengas conectadas
        try { f.contentWindow.postMessage({ type: 'STYLE_UPDATE', data: Object.assign({}, payload, { filterBar: false, platforms: null, ts: Date.now() }) }, '*'); } catch (e) {}
    }
    function designPreviewSamples() {
        const f = $('design-preview');
        if (!f || !f.contentWindow || $('modal-settings').classList.contains('hidden')) return;
        const w = f.contentWindow;
        const accumMode = $('cfg-obs-accum') ? $('cfg-obs-accum').value : 'off';
        const r = (state.settings.ranks || [])[0];
        const rank = r ? { name: r.name, icon: r.icon, color: r.color, count: r.count, showName: r.showName, badgeColor: r.badgeColor, badgeFx: r.badgeFx } : null;
        // Una sola donación de ejemplo (así la vista previa fija ocupa poco): la común o la grande
        const all = [
            { platform: 'youtube', nick: 'leandropaz1286', amount: 100, currency: 'ARS', message: '¡Qué buen stream! Saludos desde Mendoza 👋', accum: '$200' },
            { platform: 'kick', nick: 'Juan_Gamer', amount: 5000, currency: 'ARS', message: 'Para el fernet del final 🍻 aguante el canal', accum: '$12.500', rank }
        ];
        const d = all[previewBig ? 1 : 0];
        previewN++;
        let sty = null, amtColor = '', rk = d.rank;
        try { withDraftSettings(() => { rk = previewBig ? rankFor('Juan_Gamer', 'obs') : null; sty = mergedStyle(d, 'obs', rk); amtColor = amountColor(d, 'obs'); }); } catch (e) {}
        const data = Object.assign({}, d, { rank: rk, id: 'pv' + previewN, formattedAmount: formatMoney(d.amount, d.currency), sty, amtColor, accum: accumMode === 'off' ? '' : d.accum, obsHideMessage: false, obsDuration: 0 });
        // Reemplaza lo que haya: nunca se acumulan ejemplos aunque lleguen muchos cambios seguidos
        try { w.postMessage({ type: 'PREVIEW_SHOW', data }, '*'); } catch (e) {}
    }
    let previewH = 220; // alto real de los ejemplos (lo avisa la vista previa)
    function fitDesignPreview() {
        const wrap = document.querySelector('.design-preview-wrap'), f = $('design-preview');
        if (!wrap || !f) return;
        // El ancho "real" de la vista previa sigue al de las tarjetas (y se achica para entrar)
        let PW = 600;
        try { const cw = ($('cardw-seg') && $('cardw-seg').dataset.v) ? cardWFromForm() : cleanCardW(state.settings.obsCardWidth); PW = cw === 'full' ? 1100 : cw === 'auto' ? 600 : Math.max(600, cw + 50); } catch (e) {}
        f.style.width = PW + 'px';
        if (wrap.classList.contains('pv-zoom')) {
            // Ampliada: el doble de lo normal, sin pasarse de la ventana
            const z = Math.max(0.3, Math.min(2 * Math.min(1, 440 / PW), (window.innerWidth - 60) / PW, (window.innerHeight - 140) / previewH));
            wrap.style.width = Math.round(PW * z) + 'px';
            f.style.transform = 'scale(' + z + ')';
            f.style.height = previewH + 'px';
            wrap.style.height = Math.round(previewH * z) + 'px';
            return;
        }
        wrap.style.width = '';
        if (!wrap.clientWidth) return;
        const k = Math.min(1, wrap.clientWidth / PW);
        f.style.transform = 'scale(' + k + ')';
        f.style.height = previewH + 'px';
        wrap.style.height = Math.round(previewH * k) + 'px';
    }
    window.addEventListener('message', (e) => {
        const f = $('design-preview');
        if (!f || e.source !== f.contentWindow || !e.data || e.data.type !== 'SD_PREVIEW_H') return;
        const h = parseInt(e.data.h, 10);
        if (h > 40 && h < 900) { previewH = h; fitDesignPreview(); }
    });
    window.addEventListener('resize', fitDesignPreview);
    // Clic en la vista previa: se ve al doble de tamaño (clic afuera o Esc para volver)
    function previewZoom(on) {
        const wrap = document.querySelector('.design-preview-wrap'), pp = $('panel-preview');
        const v = previewView();
        const el = v === 'panel' ? pp : wrap;
        [wrap, pp].forEach(x => x.classList.remove('pv-zoom'));
        pp.style.zoom = '';
        $('preview-zoom-back').classList.toggle('hidden', !on);
        if (on) {
            el.classList.add('pv-zoom');
            if (el === pp) {
                const w = 560;
                pp.style.zoom = String(Math.max(1, Math.min(2, (window.innerWidth - 60) / w, (window.innerHeight - 140) / Math.max(80, pp.scrollHeight))));
            }
        }
        fitDesignPreview();
    }
    document.querySelector('.design-preview-wrap').addEventListener('click', () => previewZoom(!document.querySelector('.design-preview-wrap').classList.contains('pv-zoom')));
    $('preview-zoom-back').addEventListener('click', () => previewZoom(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('preview-zoom-back').classList.contains('hidden')) { e.stopPropagation(); e.preventDefault(); previewZoom(false); } }, true);
    function refreshDesignPreview() {
        fitDesignPreview();
        if (lastObsStylePayload) designPreviewStyle(lastObsStylePayload);
        designPreviewSamples();
    }
    $('cfg-obs-design').addEventListener('change', () => {
        obsDesignDraft = $('cfg-obs-design').value;
        renderDesignPicker();
        if ($('cfg-panel-design').value === 'same') { applyPanelDesign('same', obsDesignDraft); renderPanelDesignSelect('same'); }
        setSettingsDirty(true);
        sendObsStyle(); // se ve al instante en OBS y en la vista previa
        designPreviewSamples();
    });
    const cardAlphaInput = () => {
        const auto = $('cfg-obs-card-auto').checked;
        $('lbl-obs-card-alpha').textContent = auto ? 'Auto' : $('cfg-obs-card-alpha').value + '%';
        cardAlphaDraft = auto ? -1 : parseInt($('cfg-obs-card-alpha').value, 10);
        setSettingsDirty(true);
        sendObsStyle();
    };
    // Mover la barra ya elige ese porcentaje (apaga "Automático")
    ['obs', 'panel'].forEach(side => $('cfg-' + side + '-card-alpha').addEventListener('input', () => { $('cfg-' + side + '-card-auto').checked = false; }, true));
    $('cfg-obs-card-alpha').addEventListener('input', cardAlphaInput);
    // Transparencia del fondo de OBS (barra 0–100 + botones rápidos) y efecto animado
    function bgAlphaInputUi() {
        $('lbl-obs-bg-alpha').textContent = $('cfg-obs-bg-alpha').value + '%';
        document.querySelectorAll('.alpha-quick[data-alpha-target="cfg-obs-bg-alpha"] button').forEach(b => b.classList.toggle('active', b.dataset.v === $('cfg-obs-bg-alpha').value));
    }
    const bgAlphaInput = () => {
        $('lbl-obs-bg-alpha').textContent = $('cfg-obs-bg-alpha').value + '%';
        document.querySelectorAll('.alpha-quick[data-alpha-target="cfg-obs-bg-alpha"] button').forEach(b => b.classList.toggle('active', b.dataset.v === $('cfg-obs-bg-alpha').value));
        setSettingsDirty(true);
        previewLook();
        sendObsStyle();
    };
    $('cfg-obs-bg-alpha').addEventListener('input', bgAlphaInput);
    $('cfg-obs-fx-bg').addEventListener('change', () => { setSettingsDirty(true); previewLook(); sendObsStyle(); applyPanelFx(); });
    // ---- El mismo efecto de OBS también en el panel (opcional, apagado de fábrica) ----
    function applyPanelFx() {
        const open = !els.modalSettings.classList.contains('hidden');
        const on = open ? $('cfg-panel-fx').checked : !!state.settings.panelFx;
        let fx = '', bgOn = false;
        try { const ob = open ? readLookForm().obsBg : look().obsBg; fx = ob.fx || ''; bgOn = ob.fxBg === 'on'; } catch (e) {}
        const lite = open ? $('cfg-lite').checked : !!state.settings.lite;
        document.documentElement.classList.toggle('lite', !!lite);
        const show = on && fx && fx !== 'none' && !lite;
        document.documentElement.classList.toggle('panel-fx', !!show);
        document.documentElement.classList.toggle('panel-fx-xfiles', show && fx === 'xfiles' && bgOn);
        if (window.SDAnimFX) { if (SDAnimFX.setBgMode) SDAnimFX.setBgMode(bgOn ? 'on' : 'off'); if (SDAnimFX.setFront) SDAnimFX.setFront(0); }
        try { const ob2 = open ? readLookForm().obsBg : look().obsBg; if (window.SDAnimFX && SDAnimFX.setCustom) SDAnimFX.setCustom(ob2.custom); } catch (e) {}
        if (window.XFilesFX) { if (show && fx === 'xfiles') XFilesFX.start(); else XFilesFX.stop(); }
        if (window.SDAnimFX) { if (show && fx !== 'xfiles') SDAnimFX.start(fx); else SDAnimFX.stop(); }
    }
    $('cfg-panel-fx').addEventListener('change', () => { setSettingsDirty(true); applyPanelFx(); });
    $('cfg-obs-fx-alpha').addEventListener('input', () => {
        $('lbl-obs-fx-alpha').textContent = $('cfg-obs-fx-alpha').value + '%';
        document.querySelectorAll('.alpha-quick[data-alpha-target="cfg-obs-fx-alpha"] button').forEach(b => b.classList.toggle('active', b.dataset.v === $('cfg-obs-fx-alpha').value));
        setSettingsDirty(true); previewLook(); sendObsStyle();
    });
    $('cfg-obs-bg-front').addEventListener('input', () => {
        $('lbl-obs-bg-front').textContent = $('cfg-obs-bg-front').value + '%';
        document.querySelectorAll('.alpha-quick[data-alpha-target="cfg-obs-bg-front"] button').forEach(b => b.classList.toggle('active', b.dataset.v === $('cfg-obs-bg-front').value));
        setSettingsDirty(true); previewLook(); sendObsStyle();
    });
    // "Pasan por delante" solo tiene sentido si hay algún efecto
    function syncBgFrontRow() {
        const v = $('cfg-obs-bg-fx').value;
        const fx = v;
        $('row-obs-bg-front').classList.toggle('hidden', !fx || fx === 'none' || fx === 'xfiles');
        $('row-obs-fx-alpha').classList.toggle('hidden', !fx || fx === 'none');
        $('row-obs-fx-bg').classList.toggle('hidden', !fx || fx === 'none');
    }
    $('cfg-obs-bg-fx').addEventListener('change', () => { syncBgFrontRow(); renderFxPicker(); setSettingsDirty(true); previewLook(); sendObsStyle(); applyPanelFx(); });
    // ---- Tu efecto: emojis propios ----
    const CUSTOM_EMOJIS = ['⭐','🌟','✨','❤️','💖','💜','💙','💚','🔥','💧','❄️','⚡','🌈','☀️','🌙','☁️','🍀','🌸','🌺','🌻','🍁','🍂','🎈','🎉','🎁','🎂','🏆','👑','💎','💰','💵','💸','🤑','😂','😍','😎','🥳','👻','🎃','🦇','🐱','🐶','🦄','🦋','🐸','🍕','🍔','🍩','🍓','🍺','⚽','🏀','🎮','🎵','🎧','🚀','🛸','👽','💀','🤖'];
    let customFx = { emojis: ['⭐'], motion: 'fall', amount: 'normal', size: 'm' };
    function cleanCustomFx(c) {
        c = c || {};
        const em = (Array.isArray(c.emojis) ? c.emojis : []).filter(e => CUSTOM_EMOJIS.includes(e)).slice(0, 3);
        return { emojis: em.length ? em : ['⭐'], motion: ['fall', 'rise', 'float', 'side', 'random'].includes(c.motion) ? c.motion : 'fall',
            amount: ['few', 'normal', 'many'].includes(c.amount) ? c.amount : 'normal', size: ['s', 'm', 'l', 'random'].includes(c.size) ? c.size : 'm' };
    }
    function renderCustomFx() {
        const sel = customFx.emojis;
        $('custom-emojis').innerHTML = CUSTOM_EMOJIS.map(e => `<button type="button" data-emoji="${e}" class="${sel.includes(e) ? 'on' : ''}" ${!sel.includes(e) && sel.length >= 3 ? 'disabled title="Ya elegiste 3: sacá uno para cambiarlo"' : ''}>${e}</button>`).join('');
        $('custom-fx-count').textContent = sel.length;
        document.querySelectorAll('#custom-fx .seg').forEach(g => g.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === customFx[g.dataset.cfx])));
    }
    function customFxChanged() { renderCustomFx(); setSettingsDirty(true); previewLook(); sendObsStyle(); applyPanelFx(); }
    $('custom-fx').addEventListener('click', (e) => {
        const em = e.target.closest('[data-emoji]');
        if (em) {
            const v = em.dataset.emoji, i = customFx.emojis.indexOf(v);
            if (i >= 0) { if (customFx.emojis.length > 1) customFx.emojis.splice(i, 1); }
            else if (customFx.emojis.length < 3) customFx.emojis.push(v); // máximo 3: para elegir otro, sacá uno
            customFxChanged(); return;
        }
        const sb = e.target.closest('.seg button');
        if (sb) { customFx[sb.closest('.seg').dataset.cfx] = sb.dataset.v; customFxChanged(); }
    });

    // Selector visual de efectos (tarjetitas con ícono, en 3 grupos claros)
    function renderFxPicker() {
        const box = $('bgfx-picker'); if (!box) return;
        const cur = $('cfg-obs-bg-fx').value || 'none';
        const tile = k => { const m = FX_META[k]; return `<button type="button" class="fx-tile ${k === cur ? 'active' : ''}" data-fx="${k}" style="--fc:${m.c}"><i class="fa-solid fa-${m.i}"></i><span>${escapeHTML(m.n)}</span></button>`; };
        const m = FX_META[cur] || FX_META[''];
        const open = box.classList.contains('open');
        $('custom-fx').classList.toggle('hidden', cur !== 'propio');
        if (cur === 'propio') renderCustomFx();
        box.innerHTML = `<button type="button" class="fx-current" data-fx-toggle style="--fc:${m.c}"><i class="fa-solid fa-${m.i}"></i><span>${escapeHTML(m.n)}</span><em>${open ? 'Ocultar efectos' : 'Ver todos los efectos'} <i class="fa-solid fa-chevron-${open ? 'up' : 'down'}"></i></em></button>` +
            `<div class="fx-all"><div class="fx-row">${tile('none')}${tile('propio')}</div>` + FX_GROUPS.map(g => `<div class="fx-group"><div class="fx-group-title"><i class="fa-solid fa-${g.i}"></i> ${escapeHTML(g.t)} <small>${escapeHTML(g.d)}</small></div><div class="fx-row">${g.k.map(tile).join('')}</div></div>`).join('') + '</div>';
    }
    $('bgfx-picker').addEventListener('click', (e) => {
        if (e.target.closest('[data-fx-toggle]')) { $('bgfx-picker').classList.toggle('open'); renderFxPicker(); return; }
        const b = e.target.closest('[data-fx]'); if (!b) return;
        // Efectos y temas: el efecto trae sus colores (los que no tienen, dejan los tuyos)
        const tk = FX_THEME[b.dataset.fx];
        const ts = $('cfg-obs-theme');
        if (tk && THEMES[tk] && ts && ts.value !== tk && ts.value !== 'custom') { ts.value = tk; ts.dispatchEvent(new Event('change', { bubbles: true })); }
        $('cfg-obs-bg-fx').value = b.dataset.fx;
        // Al elegir un efecto, su fondo viene prendido (muchos usan las donaciones en un recuadro aparte); se puede apagar a mano
        $('cfg-obs-fx-bg').checked = !!b.dataset.fx && b.dataset.fx !== 'none';
        $('cfg-obs-bg-fx').dispatchEvent(new Event('change', { bubbles: true }));
    });
    document.querySelectorAll('.alpha-quick[data-alpha-target]').forEach(q => q.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]');
        if (!b) return;
        const r = $(q.dataset.alphaTarget); r.value = b.dataset.v;
        r.dispatchEvent(new Event('input', { bubbles: true }));
    }));
    // Botones rápidos de transparencia (Auto / 100 / 75 / 50 / 25 %)
    function syncAlphaQuick() {
        document.querySelectorAll('.alpha-quick[data-alpha]').forEach(q => {
            const side = q.dataset.alpha, auto = $('cfg-' + side + '-card-auto').checked, v = $('cfg-' + side + '-card-alpha').value;
            q.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.v === 'auto' ? auto : (!auto && b.dataset.v === String(v))));
        });
    }
    document.querySelectorAll('.alpha-quick[data-alpha]').forEach(q => q.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]');
        if (!b) return;
        const side = q.dataset.alpha, chk = $('cfg-' + side + '-card-auto'), rng = $('cfg-' + side + '-card-alpha');
        if (b.dataset.v === 'auto') chk.checked = true;
        else { chk.checked = false; rng.disabled = false; rng.value = b.dataset.v; }
        chk.dispatchEvent(new Event('change', { bubbles: true }));
        rng.dispatchEvent(new Event('input', { bubbles: true }));
        syncAlphaQuick();
    }));
    ['panel', 'obs'].forEach(side => ['input', 'change'].forEach(ev => {
        $('cfg-' + side + '-card-alpha').addEventListener(ev, syncAlphaQuick);
        $('cfg-' + side + '-card-auto').addEventListener(ev, syncAlphaQuick);
    }));

    $('cfg-obs-card-auto').addEventListener('change', cardAlphaInput);
    // La vista previa se acomoda sola cuando aparece o cambia de tamaño
    if (window.ResizeObserver) new ResizeObserver(() => fitDesignPreview()).observe(document.querySelector('.design-preview-wrap'));
    // La vista previa queda siempre abierta (se quitó "Achicar": costaba volver a encontrarla)
    (() => {
        $('obs-live-preview').classList.remove('collapsed');
        try { localStorage.removeItem('sd_preview_collapsed'); } catch (e) {}
        // Alternar el ejemplo: donación común / destacada
        const sw = $('btn-preview-sample');
        sw.addEventListener('click', () => {
            previewBig = !previewBig;
            sw.innerHTML = previewBig ? '<i class="fa-solid fa-crown"></i> <span>Ejemplo: destacada</span>' : '<i class="fa-solid fa-crown"></i> <span>Ejemplo: común</span>';
            designPreviewSamples();
            renderPanelPreview();
        });
    })();
    $('cfg-obs-accum').addEventListener('change', () => { setSettingsDirty(true); designPreviewSamples(); });
    $('design-preview').addEventListener('load', () => setTimeout(refreshDesignPreview, 150));
    $('cfg-obs-pstyle').addEventListener('change', () => { obsPStyleDraft = $('cfg-obs-pstyle').value; sendObsStyle(); });
    $('cfg-panel-pstyle').addEventListener('change', () => applyPanelPStyle($('cfg-panel-pstyle').value));
    function applyPanelPStyle(v) {
        const root = document.documentElement;
        root.classList.toggle('pstyle-color', v === 'color');
        root.classList.toggle('pstyle-both', v === 'both');
    }
    applyPanelPStyle(state.settings.panelPlatformStyle);
    const LAYOUT_FIELDS = { amount: 'cfg-lay-amount', platform: 'cfg-lay-platform', rankIcons: 'cfg-lay-rankicons', rankName: 'cfg-lay-rankname' };
    function readObsLayoutForm() {
        const o = {};
        Object.keys(LAYOUT_FIELDS).forEach(k => { o[k] = $(LAYOUT_FIELDS[k]).value; });
        return cleanObsLayout(o);
    }
    Object.values(LAYOUT_FIELDS).forEach(id => $(id).addEventListener('change', () => { obsLayoutDraft = readObsLayoutForm(); sendObsStyle(); }));
    function sendObsStyle() {
        let lk = {};
        try { lk = look(); } catch (e) {}
        const payload = {
            scale: lastObsScale, amountScale: lastObsAmount, headScale: lastObsHead,
            theme: (!lk.obsTheme || lk.obsTheme === 'same' || !THEMES[lk.obsTheme]) ? currentThemeForObs : resolveTheme(lk.obsTheme, lk.obsCustomAccent, lk.obsCustomText),
            platformColors: lk.platformColors,
            obsBg: lk.obsBg,
            // El tema de OBS elegido a propósito (no "igual que el panel"): su animación también va en la fuente de navegador
            themeOwn: !!(lk.obsTheme && lk.obsTheme !== 'same'),
            lite: !els.modalSettings.classList.contains('hidden') && $('cfg-lite') ? $('cfg-lite').checked : !!state.settings.lite,
            exitFx: !els.modalSettings.classList.contains('hidden') && $('exit-seg').dataset.v ? $('exit-seg').dataset.v : (state.settings.obsExit || 'fade'),
            hl: (() => { const open = !els.modalSettings.classList.contains('hidden'); const st = state.settings;
                return { dim: open ? $('cfg-hl-dim').checked : st.obsHlDim !== false, blur: Math.max(0, Math.min(3, parseInt(open ? $('hl-blur-seg').dataset.v : st.obsHlBlur) || 0)), grow: [0, 8, 14, 20].includes(parseInt(open ? $('hl-grow-seg').dataset.v : st.obsHlGrow)) ? parseInt(open ? $('hl-grow-seg').dataset.v : st.obsHlGrow) : 0 }; })(),
            ack: !els.modalSettings.classList.contains('hidden') && $('ack-seg').dataset.v ? $('ack-seg').dataset.v : (state.settings.obsAck || 'off'),
            showBtn: !els.modalSettings.classList.contains('hidden') ? $('cfg-obs-showbtn').checked : state.settings.obsShowBtn === true,
            ...style29(),
            filterBar: state.settings.obsFilterBar !== false,
            platforms: visiblePlatforms(),
            layout: cleanObsLayout(obsLayoutDraft || state.settings.obsLayout),
            platformStyle: obsPStyleDraft || state.settings.obsPlatformStyle || 'tag',
            lang: window.SD_LANG === 'en' ? 'en' : 'es',
            textShadow: state.settings.obsTextShadow !== false,
            design: designBase(obsDesignDraft || state.settings.obsDesign || 'tarjeta'),
            cd: cdPayload((cdGet(obsDesignDraft || state.settings.obsDesign) || {}).p),
            // Colores propios de la tarjeta (valen para cualquier diseño y tema); un diseño propio puede traer los suyos
            cardColor: ((cdGet(obsDesignDraft || state.settings.obsDesign) || {}).p || {}).bg || lk.obsCardColor || '',
            textColor: lk.obsCustomText || '',
            cardAlpha: (v => v >= 0 && v <= 100 ? v / 100 : null)((p => p && p.ba >= 0 ? p.ba : null)((cdGet(obsDesignDraft || state.settings.obsDesign) || {}).p) ?? (cardAlphaDraft != null ? cardAlphaDraft : Number(state.settings.obsCardAlpha))),
            smoke: [0, 1, 2, 3].includes(state.settings.obsSmoke) ? state.settings.obsSmoke : 2,
            // Cómo se ve la fuente "Destacadas"
            feat: { design: state.settings.featDesign && state.settings.featDesign !== 'same' ? designBase(state.settings.featDesign) : 'same', cd: cdPayload((cdGet(state.settings.featDesign) || {}).p), cardColor: ((cdGet(state.settings.featDesign) || {}).p || {}).bg || '', clear: state.settings.featClear !== false, smoke: [0, 1, 2, 3].includes(state.settings.featSmoke) ? state.settings.featSmoke : 2 },
            ts: Date.now()
        };
        lastObsStylePayload = payload;
        designPreviewStyle(payload);
        obsWsSend({ type: 'STYLE_UPDATE', data: payload });
        try { localStorage.setItem('obs_style', JSON.stringify(payload)); } catch (e) {}
        overlayPost({ type: 'STYLE_UPDATE', data: payload });
    }

    function updateTextScaleLabels() {
        const p = $('cfg-panel-text'), o = $('cfg-obs-text');
        if (p) $('lbl-panel-text').textContent = Math.round(p.value * 100) + '%';
        if (o) $('lbl-obs-text').textContent = Math.round(o.value * 100) + '%';
        const a = $('cfg-obs-amount');
        if (a) $('lbl-obs-amount').textContent = Math.round(a.value * 100) + '%';
        if ($('cfg-panel-head')) $('lbl-panel-head').textContent = Math.round($('cfg-panel-head').value * 100) + '%';
        if ($('cfg-obs-head')) $('lbl-obs-head').textContent = Math.round($('cfg-obs-head').value * 100) + '%';
    }

    function initTextScales() {
        applyTextScales();
        ['cfg-panel-text', 'cfg-obs-text', 'cfg-obs-amount', 'cfg-panel-head', 'cfg-obs-head'].forEach(id => {
            $(id).addEventListener('input', () => {
                updateTextScaleLabels();
                // Vista previa en vivo (se confirma con "Guardar cambios"; con "Cancelar" vuelve atrás)
                applyTextScales($('cfg-panel-text').value, $('cfg-obs-text').value, $('cfg-obs-amount').value, $('cfg-panel-head').value, $('cfg-obs-head').value);
            });
        });
        $('btn-obs-preview').addEventListener('click', () => {
            if (!overlayAny()) {
                showToast('Cerrá Opciones para ver el ejemplo en la lista', 'info');
            }
            const sample = {
                id: 'preview_' + Date.now(), platform: 'ceneka', nick: 'Ejemplo', amount: 1500, currency: 'ARS',
                formattedAmount: '$1.500', message: 'Así se ve una alerta con este tamaño de texto.',
                obsHideMessage: false, obsDuration: 6, _t: Date.now()
            };
            try {
                const queue = JSON.parse(localStorage.getItem('obs_donation_queue') || '[]');
                queue.push(sample);
                localStorage.setItem('obs_donation_queue', JSON.stringify(queue));
            } catch (e) {}
            overlayPost({ type: 'NEW_DONATION', data: sample });
        });
        document.querySelectorAll('[data-scale-reset]').forEach(btn => btn.addEventListener('click', () => {
            $(btn.dataset.scaleReset).value = btn.dataset.scaleDefault || 1;
            $(btn.dataset.scaleReset).dispatchEvent(new Event('input', { bubbles: true }));
        }));
    }

    // ==========================================================================
    // RESTABLECER (configuración / de fábrica)
    // ==========================================================================
    const APP_STORAGE_KEYS = [
        'streamdonations_settings', 'streamdonations_chats_db', 'streamdonations_toolbar_visible',
        'obs_donation_queue', 'obs_dismiss_queue', 'obs_mark_read_queue', 'obs_goal_state', 'obs_alerts_update'
    ];

    function clearOverlayForReset() {
        dismissOverlayAlert('all');
        const goalOff = { enabled: false };
        wsGoal = goalOff;
        obsWsSend({ type: 'GOAL_UPDATE', data: goalOff });
        try { localStorage.setItem('obs_goal_state', JSON.stringify(goalOff)); } catch (e) {}
        overlayPost({ type: 'GOAL_UPDATE', data: goalOff });
    }

    async function resetConfig() {
        const keepToken = $('reset-keep-token').checked;
        if (!await askConfirm('¿Restablecer toda la configuración a como venía de fábrica?\n\nEl historial de donaciones no se borra.' + (keepToken ? '\nLos tokens (StreamElements y Streamlabs) se conservan.' : '\nTambién se borran los tokens de StreamElements y Streamlabs.'))) return;
        if (state.isSimulating) stopSimulation(true);
        const token = state.settings.slToken || '';
        const seChannels = state.settings.seChannels || [];
        try {
            localStorage.removeItem('streamdonations_settings');
            localStorage.removeItem('streamdonations_toolbar_visible');
            if (keepToken) localStorage.setItem('streamdonations_settings', JSON.stringify({ slToken: token, seChannels }));
        } catch (e) {}
        clearOverlayForReset();
        disconnectStreamlabs();
        disconnectAllSE();
        setTimeout(() => location.reload(), 300);
    }

    async function factoryReset() {
        if ($('reset-confirm-input').value.trim().toUpperCase() !== 'BORRAR') return;
        if (!await askConfirm('ÚLTIMA CONFIRMACIÓN\n\nSe borra TODO: configuración, token e historial de donaciones. No se puede deshacer.\n\n¿Continuar?')) return;
        if (state.isSimulating) stopSimulation(true);
        const realCount = state.donations.filter(d => !d.isTest).length;
        if ($('reset-backup').checked && realCount > 0) {
            exportDonationsToFile();
        }
        clearOverlayForReset();
        disconnectStreamlabs();
        disconnectAllSE();
        // Esperar un momento para que se descargue la copia y OBS reciba la limpieza
        setTimeout(() => {
            try { APP_STORAGE_KEYS.forEach(k => localStorage.removeItem(k)); } catch (e) {}
            // Imágenes y sonidos elegidos (guardados aparte)
            if (window.SDStore) ['panelBg', 'obsBg', 'cardCorner', 'cardBg', 'alertSound', 'alertSoundBig', ...(state.settings.customIcons || []).map(ic => 'icon:' + ic.id)].forEach(k => { try { SDStore.del(k).catch(() => {}); } catch (e) {} });
            // La ventana de OBS necesita saber que tiene que limpiar todo
            try { localStorage.setItem('obs_dismiss_queue', JSON.stringify([{ id: 'all', _t: Date.now() }])); } catch (e) {}
            location.reload();
        }, 1200);
    }

    function initReset() {
        $('btn-reset-config').addEventListener('click', resetConfig);
        $('reset-confirm-input').addEventListener('input', (e) => {
            $('btn-factory-reset').disabled = e.target.value.trim().toUpperCase() !== 'BORRAR';
        });
        $('btn-factory-reset').addEventListener('click', factoryReset);
    }

    // --- Helpers ---
    function formatTimeAgo(timestamp) {
        const seconds = Math.floor((Date.now() - timestamp) / 1000);
        if (seconds < 60) return 'Hace un momento';
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return `Hace ${minutes}m`;
        const hours = Math.floor(minutes / 60);
        return `Hace ${hours}h`;
    }

    function escapeHTML(str) {
        if (!str) return '';
        return String(str).replace(/[&<>'"]/g, 
            tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
        );
    }

    // ==========================================================================
    // DESTACAR: formulario del efecto y de los rangos
    // ==========================================================================
    let ranksDraft = [];
    function updateHighlightForm() {
        $('fx-picker').classList.toggle('hidden', !$('cfg-fx-enabled').checked);
        $('ranks-box').classList.toggle('hidden', !$('cfg-ranks-enabled').checked);

    }
    function syncRanksDraft() {
        const v = (id, d) => $(id) ? $(id).value : d;
        ranksDraft = ranksDraft.map((r, i) => ({
            ...r,
            name: v('rank-name-' + i, r.name),
            mode: v('rank-mode-' + i, r.mode),
            min: v('rank-min-' + i, r.min),
            users: v('rank-users-' + i, r.users),
            color: v('rank-color-' + i, r.color),
            count: v('rank-count-' + i, r.count),
            badgeColor: $('rank-bgon-' + i) ? ($('rank-bgon-' + i).checked ? v('rank-bg-' + i, r.badgeColor) : '') : r.badgeColor,
            badgeFx: r.badgeFx,
            style: v('rank-style-' + i, r.style || '')
        }));
    }
    function rankPreviewHTML(r) {
        const color = HEX_RE.test(r.color || '') ? r.color : '#60A5FA';
        return rankBadgeHTML({ name: r.name || 'Rango', icon: cleanIcon(r.icon), color,
            count: Math.min(5, Math.max(1, parseInt(r.count) || 1)), total: 0, manual: r.mode === 'manual',
            badgeColor: HEX_RE.test(r.badgeColor || '') ? r.badgeColor : '', badgeFx: RANK_FX.includes(r.badgeFx) ? r.badgeFx : 'none', showName: true },
            (styleById(r.style, stylesDraft) || { parts: {} }).parts.rank);
    }
    const RANK_FX_LABELS = { none: 'Sin efecto', shine: 'Destello', pulse: 'Latido', glow: 'Brillo', rainbow: 'Arcoíris' };
    function renderRanksForm() {
        const wrap = $('ranks-list');
        if (!ranksDraft.length) { wrap.innerHTML = '<p class="pane-note">No hay rangos. Agregá uno.</p>'; return; }
        const order = ranksDraft.map((r, i) => i); // en el mismo orden: no se mueven mientras editás
        wrap.innerHTML = order.map(i => {
            const r = ranksDraft[i];
            const icon = cleanIcon(r.icon);
            const color = HEX_RE.test(r.color || '') ? r.color : '#60A5FA';
            const cnt = Math.min(5, Math.max(1, parseInt(r.count) || 1));
            const manual = r.mode === 'manual';
            const bg = HEX_RE.test(r.badgeColor || '') ? r.badgeColor : '';
            const fx = RANK_FX.includes(r.badgeFx) ? r.badgeFx : 'none';
            const nUsers = String(r.users || '').split(/\n+/).filter(x => x.trim()).length;
            return `
            <div class="rank-row rank-card" style="--rank-color:${color}">
                <div class="rank-line">
                    <button type="button" class="rank-icon-btn" data-rank-icon="${i}" title="Elegir ícono">${iconHTML(icon, 1)}</button>
                    <input type="text" id="rank-name-${i}" class="rank-name-input" maxlength="24" value="${escapeHTML(r.name)}" placeholder="Nombre del rango" aria-label="Nombre del rango">
                    <label class="rank-field"><span>íconos</span><select id="rank-count-${i}" aria-label="Cantidad de íconos">${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${n === cnt ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
                    <input type="color" id="rank-color-${i}" class="bg-color-input" value="${color}" title="Color de los íconos">
                    <button type="button" class="btn btn-outline-danger btn-sm" data-rank-remove="${i}" title="Quitar este rango"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div class="rank-line">
                    <label class="rank-field"><span>Cómo se gana</span><select id="rank-mode-${i}" data-rank-mode="${i}">
                        <option value="auto"${manual ? '' : ' selected'}>Por lo que donó</option>
                        <option value="manual"${manual ? ' selected' : ''}>Lo doy yo a mano</option></select></label>
                    ${manual ? `<span class="pane-note rank-users-count">${nUsers} persona${nUsers === 1 ? '' : 's'}</span>`
                             : `<label class="rank-field"><span>desde $</span><input type="number" id="rank-min-${i}" min="0" step="500" value="${Math.max(0, parseInt(r.min) || 0)}" aria-label="Monto mínimo en pesos"></label>`}
                </div>
                ${manual ? `<textarea id="rank-users-${i}" class="rank-users" rows="3" spellcheck="false" placeholder="Un nombre por línea, tal como aparece en la donación">${escapeHTML(r.users || '')}</textarea>` : ''}
                <div class="rank-line">
                    <label class="rank-field rank-check"><input type="checkbox" id="rank-bgon-${i}"${bg ? ' checked' : ''}><span>Color del cartel</span></label>
                    <input type="color" id="rank-bg-${i}" class="bg-color-input" value="${bg || color}" title="Color de fondo del cartel con el nombre"${bg ? '' : ' disabled'}>
                    <label class="rank-field"><span>Estilo</span><select id="rank-style-${i}" class="style-select" aria-label="Estilo del rango">${styleOptionsHTML(r.style || '')}</select></label>
                    <span class="rank-preview" id="rank-preview-${i}">${rankPreviewHTML(r)}</span>
                </div>
            </div>`;
        }).join('');
    }
    // ---- Selector de íconos: buscador, marcas, emojis e imágenes propias ----
    let iconPopTab = 'fa', iconPopQuery = '', iconPopRank = -1;
    const normTxt = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
    function searchIcons(list, q) {
        if (!q) return list;
        const nq = normTxt(q);
        const tokens = new Set();
        Object.entries(ICON_LIB.es || {}).forEach(([k, v]) => { const nk = normTxt(k); if (nk.startsWith(nq) || (nq.length >= 4 && nq.startsWith(nk))) v.split(' ').forEach(t => t && tokens.add(t)); });
        // Una palabra coincide con una parte entera del nombre ("cat" sí con "cat", no con "certificate")
        const partMatch = (n, t) => n === t || n.startsWith(t + '-') || n.endsWith('-' + t) || n.includes('-' + t + '-');
        const exact = [], byEs = [], byName = [];
        const nq2 = nq.replace(/\s+/g, '-');
        list.forEach(e => {
            const names = e.split('|');
            if (names.some(n => tokens.has(n) || n === nq2)) exact.push(e);
            else if ([...tokens].some(t => names.some(n => partMatch(n, t)))) byEs.push(e);
            else if (names.some(n => n.includes(nq2))) byName.push(e);
        });
        return exact.concat(byEs, byName);
    }
    function renderIconPop() {
        const pop = $('icon-pop');
        const cur = iconPopRank >= 0 && ranksDraft[iconPopRank] ? cleanIcon(ranksDraft[iconPopRank].icon) : '';
        const tabs = [['fa', 'fa-icons', 'Íconos'], ['fab', 'fa-hashtag', 'Marcas'], ['emoji', 'fa-face-smile', 'Emojis'], ['img', 'fa-image', 'Mis imágenes']]
            .map(([k, ic, t]) => `<button type="button" class="icon-tab${iconPopTab === k ? ' active' : ''}" data-icon-tab="${k}"><i class="fa-solid ${ic}"></i> ${t}</button>`).join('');
        let body = '';
        if (iconPopTab === 'fa' || iconPopTab === 'fab') {
            const list = searchIcons(iconPopTab === 'fa' ? ICON_LIB.solid : ICON_LIB.brands, iconPopQuery);
            const cls = iconPopTab === 'fa' ? 'fa-solid' : 'fa-brands';
            body = list.length ? list.map(e => { const n = e.split('|')[0]; const v = iconPopTab + ':' + n;
                return `<button type="button" class="icon-choice${cur === v ? ' active' : ''}" data-pick-icon="${v}" title="${escapeHTML(n)}"><i class="${cls} fa-${n}"></i></button>`; }).join('')
                : '<p class="pane-note icon-empty">No encontré íconos con esa palabra. Probá con otra (por ejemplo "fuego", "gato", "corona").</p>';
        } else if (iconPopTab === 'emoji') {
            body = (ICON_LIB.emojis || []).map(em => { const v = 'emoji:' + em;
                return `<button type="button" class="icon-choice emoji${cur === v ? ' active' : ''}" data-pick-icon="${escapeHTML(v)}">${escapeHTML(em)}</button>`; }).join('');
        } else {
            const list = Array.isArray(state.settings.customIcons) ? state.settings.customIcons : [];
            body = list.map(ic => { const v = 'img:' + ic.id;
                return `<div class="icon-custom"><button type="button" class="icon-choice${cur === v ? ' active' : ''}" data-pick-icon="${v}" title="${escapeHTML(ic.name)}">${customIconUrls[ic.id] ? `<img src="${customIconUrls[ic.id]}" alt="">` : '<i class="fa-solid fa-image"></i>'}</button>
                    <button type="button" class="icon-del" data-del-icon="${ic.id}" title="Borrar esta imagen"><i class="fa-solid fa-xmark"></i></button></div>`; }).join('') +
                `<button type="button" class="icon-choice icon-upload" id="btn-icon-upload" title="Subir imagen"><i class="fa-solid fa-plus"></i></button>`;
        }
        const searchBar = (iconPopTab === 'fa' || iconPopTab === 'fab')
            ? `<input type="search" id="icon-search" class="icon-search" placeholder="Buscar: fuego, gato, corona, dinero…" value="${escapeHTML(iconPopQuery)}" autocomplete="off">` : '';
        const foot = iconPopTab === 'emoji'
            ? `<div class="icon-foot"><input type="text" id="icon-emoji-own" maxlength="16" placeholder="O pegá cualquier emoji acá" autocomplete="off"><button type="button" class="btn btn-outline btn-sm" id="btn-icon-emoji-own">Usar</button></div>`
            : iconPopTab === 'img' ? '<small class="pane-note icon-foot-note">PNG, GIF (animado), WebP, JPG o SVG, hasta 200 KB. Se guardan en esta PC. Se ven en el panel y en OBS.</small>' : '';
        pop.innerHTML = `<div class="icon-tabs">${tabs}</div>${searchBar}<div class="icon-grid">${body}</div>${foot}`;
        const sb = $('icon-search');
        if (sb) { sb.addEventListener('input', () => { iconPopQuery = sb.value; const pos = sb.selectionStart; renderIconPop(); const nb = $('icon-search'); nb.focus(); nb.setSelectionRange(pos, pos); }); }
    }
    function openIconPop(i, btn) {
        iconPopRank = i;
        const cur = cleanIcon(ranksDraft[i] && ranksDraft[i].icon);
        iconPopTab = cur.split(':')[0];
        const pop = $('icon-pop');
        if (pop.parentElement !== document.body) document.body.appendChild(pop); // así nunca queda cortado dentro de Opciones
        renderIconPop();
        pop.classList.remove('hidden');
        const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
        pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
        pop.style.top = (r.bottom + h + 8 < innerHeight ? r.bottom + 6 : Math.max(8, r.top - h - 6)) + 'px';
        const sb = $('icon-search'); if (sb) sb.focus();
    }
    function pickIcon(v) {
        if (iconPopRank < 0 || !ranksDraft[iconPopRank]) return;
        ranksDraft[iconPopRank].icon = cleanIcon(v);
        $('icon-pop').classList.add('hidden');
        renderRanksForm();
        setSettingsDirty(true);
    }
    function uploadCustomIcon() {
        const inp = document.createElement('input');
        inp.type = 'file'; inp.accept = 'image/png,image/gif,image/webp,image/jpeg,image/svg+xml';
        inp.addEventListener('change', () => {
            const f = inp.files && inp.files[0];
            if (!f) return;
            if (!/^image\/(png|gif|webp|jpeg|svg\+xml)$/.test(f.type)) { showToast('Elegí una imagen PNG, GIF, WebP, JPG o SVG', 'warning'); return; }
            if (f.size > 200 * 1024) { showToast('La imagen pesa más de 200 KB. Achicala un poco.', 'warning'); return; }
            const list = Array.isArray(state.settings.customIcons) ? state.settings.customIcons : (state.settings.customIcons = []);
            if (list.length >= 40) { showToast('Máximo 40 imágenes propias', 'info'); return; }
            const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => (b % 36).toString(36)).join('') + Date.now().toString(36).slice(-4);
            SDStore.put('icon:' + id, f).then(() => {
                customIconUrls[id] = URL.createObjectURL(f);
                list.push({ id, name: String(f.name || 'imagen').replace(/[<>]/g, '').slice(0, 60) });
                persistSettings();
                pickIcon('img:' + id);
                showToast('Imagen agregada', 'success');
            }).catch(() => showToast('No se pudo guardar la imagen', 'warning'));
        });
        inp.click();
    }
    async function deleteCustomIcon(id) {
        if (!await askConfirm('¿Borrar esta imagen? Los rangos que la usan vuelven a un ícono común.')) return;
        state.settings.customIcons = (state.settings.customIcons || []).filter(ic => ic.id !== id);
        ranksDraft.forEach(r => { if (r.icon === 'img:' + id) r.icon = 'fa:star'; });
        (state.settings.ranks || []).forEach(r => { if (r.icon === 'img:' + id) r.icon = 'fa:star'; });
        persistSettings();
        try { SDStore.del('icon:' + id); } catch (e) {}
        if (customIconUrls[id]) { URL.revokeObjectURL(customIconUrls[id]); delete customIconUrls[id]; }
        renderIconPop(); renderRanksForm(); render();
    }
    function initHighlightForm() {
        ['cfg-fx-enabled', 'cfg-ranks-enabled'].forEach(id => { $(id).addEventListener('input', updateHighlightForm); $(id).addEventListener('change', updateHighlightForm); });
        $('btn-add-rank').addEventListener('click', () => {
            syncRanksDraft();
            if (ranksDraft.length >= 10) { showToast('Máximo 10 rangos', 'info'); return; }
            const top = ranksDraft.reduce((m, r) => Math.max(m, parseFloat(r.min) || 0), 0);
            ranksDraft.push({ name: 'Nuevo rango', mode: 'auto', min: top ? top * 2 : 5000, users: '', icon: 'medal', color: '#34D399', count: 1, badgeColor: '', badgeFx: 'none' });
            renderRanksForm();
            setSettingsDirty(true);
        });
        $('ranks-list').addEventListener('click', (e) => {
            const rm = e.target.closest('[data-rank-remove]');
            if (rm) { syncRanksDraft(); ranksDraft.splice(parseInt(rm.dataset.rankRemove), 1); renderRanksForm(); setSettingsDirty(true); return; }
            const ib = e.target.closest('[data-rank-icon]');
            if (ib) { e.stopPropagation(); syncRanksDraft(); openIconPop(parseInt(ib.dataset.rankIcon), ib); }
        });
        const onRankInput = (e) => {
            const m = /^rank-(name|color|count|mode|bgon|bg|fx|users|min|style)-(\d+)$/.exec(e.target.id || '');
            if (!m) return;
            syncRanksDraft();
            const i = +m[2], r = ranksDraft[i];
            if (m[1] === 'mode') { renderRanksForm(); return; }
            if (m[1] === 'bgon') { const c = $('rank-bg-' + i); if (c) c.disabled = !e.target.checked; syncRanksDraft(); }
            const row = e.target.closest('.rank-row');
            if (row && HEX_RE.test(r.color)) row.style.setProperty('--rank-color', r.color);
            const pv = $('rank-preview-' + i);
            if (pv) pv.innerHTML = rankPreviewHTML(ranksDraft[i]);
        };
        $('ranks-list').addEventListener('input', onRankInput);
        $('ranks-list').addEventListener('change', onRankInput);
        $('icon-pop').addEventListener('click', (e) => {
            e.stopPropagation();
            const t = e.target.closest('[data-icon-tab]');
            if (t) { iconPopTab = t.dataset.iconTab; iconPopQuery = ''; renderIconPop(); const sb = $('icon-search'); if (sb) sb.focus(); return; }
            const del = e.target.closest('[data-del-icon]');
            if (del) { deleteCustomIcon(del.dataset.delIcon); return; }
            if (e.target.closest('#btn-icon-upload')) { uploadCustomIcon(); return; }
            if (e.target.closest('#btn-icon-emoji-own')) {
                const v = ($('icon-emoji-own').value || '').trim();
                if (!EMOJI_RE.test(v)) { showToast('Pegá un emoji (sin letras ni números)', 'info'); return; }
                pickIcon('emoji:' + v); return;
            }
            const b = e.target.closest('[data-pick-icon]');
            if (b) pickIcon(b.dataset.pickIcon);
        });
        $('icon-pop').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); $('icon-pop').classList.add('hidden'); } });
        document.addEventListener('click', (e) => { if (!e.target.closest('#icon-pop')) $('icon-pop').classList.add('hidden'); });
    }
    initHighlightForm();

    // Color del monto: filas "desde $X → color"
    let amtDraft = [];
    function syncAmtDraft() {
        amtDraft = amtDraft.map((r, i) => ({
            min: $('amt-min-' + i) ? $('amt-min-' + i).value : r.min,
            color: $('amt-color-' + i) ? $('amt-color-' + i).value : r.color
        }));
    }
    function renderAmtForm() {
        const wrap = $('amt-list');
        if (!amtDraft.length) { wrap.innerHTML = '<p class="pane-note">No hay colores. Agregá uno.</p>'; return; }
        const order = amtDraft.map((r, i) => i).sort((a, b) => (parseFloat(amtDraft[a].min) || 0) - (parseFloat(amtDraft[b].min) || 0));
        wrap.innerHTML = order.map(i => {
            const r = amtDraft[i];
            const color = HEX_RE.test(r.color || '') ? r.color : '#34D399';
            const min = Math.max(0, parseInt(r.min) || 0);
            return `
            <div class="rank-row amt-row" style="--rank-color:${color}">
                <label class="rank-field"><span>desde $</span><input type="number" id="amt-min-${i}" min="0" step="500" value="${min}" aria-label="Monto desde, en pesos"></label>
                <input type="color" id="amt-color-${i}" class="bg-color-input" value="${color}" title="Color del monto">
                <span class="amount-badge amt-preview" id="amt-preview-${i}" style="--accent-color:${color}">${escapeHTML(formatMoney(min || 1000, 'LOCAL'))}</span>
                <button type="button" class="btn btn-outline-danger btn-sm" data-amt-remove="${i}" title="Quitar este color"><i class="fa-solid fa-xmark"></i></button>
            </div>`;
        }).join('');
    }
    function updateAmtVisibility() { $('amt-box').classList.toggle('hidden', !$('cfg-amt-enabled').checked); }
    function initAmtForm() {
        $('cfg-amt-enabled').addEventListener('change', updateAmtVisibility);
        $('btn-add-amt').addEventListener('click', () => {
            syncAmtDraft();
            if (amtDraft.length >= 10) { showToast('Máximo 10 colores', 'info'); return; }
            const top = amtDraft.reduce((m, r) => Math.max(m, parseFloat(r.min) || 0), 0);
            amtDraft.push({ min: top ? top * 2 : 1000, color: '#E879F9' });
            renderAmtForm();
            setSettingsDirty(true);
        });
        $('amt-list').addEventListener('click', (e) => {
            const rm = e.target.closest('[data-amt-remove]');
            if (rm) { syncAmtDraft(); amtDraft.splice(parseInt(rm.dataset.amtRemove), 1); renderAmtForm(); setSettingsDirty(true); }
        });
        $('amt-list').addEventListener('input', (e) => {
            const m = /^amt-(min|color)-(\d+)$/.exec(e.target.id || '');
            if (!m) return;
            syncAmtDraft();
            const i = +m[2], r = amtDraft[i], pv = $('amt-preview-' + i);
            const color = HEX_RE.test(r.color) ? r.color : '#34D399';
            if (pv) { pv.style.setProperty('--accent-color', color); pv.textContent = formatMoney(Math.max(0, parseInt(r.min) || 0) || 1000, 'LOCAL'); }
            const row = e.target.closest('.rank-row'); if (row) row.style.setProperty('--rank-color', color);
        });
    }
    initAmtForm();

    // ==========================================================================
    // ESTILOS: menús para elegirlos y la ventana para crearlos/editarlos
    // ==========================================================================
    let stylesDraft = [];
    const PART_LABELS = { card: ['fa-square', 'Tarjeta'], msg: ['fa-message', 'Mensaje'], nick: ['fa-user', 'Nick'], rank: ['fa-crown', 'Rango'], amount: ['fa-coins', 'Monto'] };
    const FX_NAMES = { none: 'Nada', pulse: 'Latido', glow: 'Brillo', breathe: 'Respiración', neon: 'Neón', rainbow: 'Arcoíris', gradient: 'Degradado',
        snake: 'Serpiente', 'snake-left': 'Serpiente (al revés)', snake2: 'Serpiente doble', dash: 'Guiones', tick: 'Reloj', shine: 'Destello', double: 'Borde doble' };
    function styleOptionsHTML(sel) {
        return '<option value="">Sin estilo</option>' + stylesDraft.map(x => `<option value="${x.id}"${x.id === sel ? ' selected' : ''}>${escapeHTML(x.name)}</option>`).join('');
    }
    function fillStyleSelect(el, sel) { if (el) el.innerHTML = styleOptionsHTML(sel); }
    function renderStyleChips() {
        const wrap = $('styles-chips');
        if (!wrap) return;
        wrap.innerHTML = stylesDraft.map(x => `<span class="style-chip" data-edit-style="${x.id}" title="Editar">${escapeHTML(x.name)}</span>`).join('') || '<span class="pane-note">No hay estilos todavía.</span>';
    }
    function refreshStyleSelects() {
        const fs = $('cfg-fx-style'); fillStyleSelect(fs, fs.value);
        const ffs = $('cfg-feat-style'); if (ffs) fillStyleSelect(ffs, ffs.value);
        renderStyleChips();
        syncRanksDraft(); renderRanksForm();
    }

    let edStyle = null, edPart = 'card';
    // Tarjeta de ejemplo que usa exactamente el mismo dibujo que el panel
    function stylePreviewHTML(x) {
        const pr = x.parts || {};
        const ring = (p) => p ? ringHTML(p) : '';
        const nk = tfxAttr(pr.nick), am = tfxAttr(pr.amount);
        const badge = rankBadgeHTML({ name: 'Rango', icon: 'fa:crown', color: '#FBBF24', count: 2, total: 0, manual: true, badgeColor: '', badgeFx: 'none', showName: true }, pr.rank);
        return `<div class="donation-card pf-ceneka style-demo${pr.card ? ' sfx-host' : ''}">${ring(pr.card)}
            <div class="card-header"><div class="donor-info"><div class="donor-avatar">A</div><div class="donor-meta"><div class="donor-nick">
                <span class="donor-nick-text${nk.cls}"${nk.style ? ` style="${nk.style}"` : ''}>Alguien</span>${badge}
                <span class="amount-badge${am.cls}"${am.style ? ` style="${am.style}"` : ''}>$5.000</span>
            </div></div></div></div>
            <div class="card-message${pr.msg ? ' sfx-host' : ''}">${ring(pr.msg)}¡Así se ve una donación con este estilo!</div></div>`;
    }
    function tileHTML(part, fx, cur) {
        const p = { fx, c1: cur ? cur.c1 : '#FFD700', c2: cur ? cur.c2 : '#FF4D00', gi: 1, sp: 1 };
        let demo;
        if (fx === 'none') demo = '<span class="tile-none"><i class="fa-solid fa-ban"></i></span>';
        else if (part === 'card' || part === 'msg') demo = `<span class="tile-box sfx-host">${ringHTML(p)}</span>`;
        else if (part === 'rank') demo = `<span class="rank-name bfx bfx-${fx}" style="${partVars(p)}">Rango</span>`;
        else demo = `<span class="tile-text tfx tfx-${fx}" style="${partVars(p)}">Aa</span>`;
        const on = (cur ? cur.fx : 'none') === fx;
        return `<button type="button" class="style-tile${on ? ' active' : ''}" data-tile-fx="${fx}" aria-pressed="${on}">${demo}<span class="tile-label">${FX_NAMES[fx]}</span></button>`;
    }
    function renderStyleEditor() {
        const list = $('styles-list');
        list.innerHTML = stylesDraft.map(x => `<button type="button" class="styles-item${edStyle && edStyle.id === x.id ? ' active' : ''}" data-pick-style="${x.id}">${escapeHTML(x.name)}</button>`).join('');
        const main = document.querySelector('.styles-main');
        main.classList.toggle('hidden', !edStyle);
        if (!edStyle) return;
        $('style-name').value = edStyle.name;
        $('style-preview').innerHTML = stylePreviewHTML(edStyle);
        $('style-parts').innerHTML = STYLE_PARTS.map(k => {
            const has = !!(edStyle.parts[k]);
            return `<button type="button" role="tab" class="style-part-tab${edPart === k ? ' active' : ''}" data-part="${k}" aria-selected="${edPart === k}"><i class="fa-solid ${PART_LABELS[k][0]}"></i> ${PART_LABELS[k][1]}${has ? ' <span class="part-dot"></span>' : ''}</button>`;
        }).join('');
        const cur = edStyle.parts[edPart] || null;
        $('style-tiles').innerHTML = PART_FX[edPart].map(fx => tileHTML(edPart, fx, cur)).join('');
        const fx = cur ? cur.fx : 'none';
        $('style-colors').classList.toggle('hidden', NO_COLOR_FX.has(fx));
        $('style-c2-wrap').classList.toggle('hidden', !TWO_COLOR_FX.has(fx) && !(fx === 'gradient'));
        $('style-more').classList.toggle('hidden', fx === 'none');
        $('style-glow-note').classList.toggle('hidden', !GLOW_FX.has(fx));
        if (cur) {
            $('style-c1').value = cur.c1; $('style-c2').value = cur.c2;
            $('style-gi').value = cur.gi; $('style-sp').value = cur.sp;
            $('lbl-style-gi').textContent = cur.gi.toFixed(1) + '×'; $('lbl-style-sp').textContent = cur.sp.toFixed(1) + '×';
        }
    }
    function openStyleEditor(id) {
        edStyle = styleById(id, stylesDraft) || stylesDraft[0] || null;
        edPart = edStyle ? (STYLE_PARTS.find(k => edStyle.parts[k]) || 'card') : 'card';
        renderStyleEditor();
        $('modal-styles').classList.remove('hidden');
    }
    function closeStyleEditor() {
        $('modal-styles').classList.add('hidden');
        refreshStyleSelects();
    }
    function styleChanged() { setSettingsDirty(true); renderStyleEditor(); }
    function newStyleId(base) {
        const b = (normTxt(base).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'estilo').slice(0, 30);
        let id = b, n = 2;
        while (stylesDraft.some(x => x.id === id)) id = b + '-' + n++;
        return id;
    }
    function initStyleEditor() {
        $('btn-edit-styles').addEventListener('click', () => openStyleEditor(stylesDraft[0] && stylesDraft[0].id));
        $('styles-chips').addEventListener('click', (e) => { const c = e.target.closest('[data-edit-style]'); if (c) openStyleEditor(c.dataset.editStyle); });
        $('btn-close-styles').addEventListener('click', closeStyleEditor);
        $('btn-styles-done').addEventListener('click', closeStyleEditor);
        $('modal-styles').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeStyleEditor(); } });
        $('styles-list').addEventListener('click', (e) => {
            const b = e.target.closest('[data-pick-style]'); if (!b) return;
            edStyle = styleById(b.dataset.pickStyle, stylesDraft);
            edPart = STYLE_PARTS.find(k => edStyle.parts[k]) || 'card';
            renderStyleEditor();
        });
        $('btn-style-new').addEventListener('click', () => {
            if (stylesDraft.length >= 30) { showToast('Máximo 30 estilos', 'info'); return; }
            const x = { id: newStyleId('Mi estilo'), name: 'Mi estilo', parts: { card: { fx: 'glow', c1: '#8B5CF6', c2: '#22D3EE', gi: 1, sp: 1 } } };
            stylesDraft.push(x); edStyle = x; edPart = 'card'; styleChanged();
            $('style-name').focus(); $('style-name').select();
        });
        $('btn-style-dup').addEventListener('click', () => {
            if (!edStyle || stylesDraft.length >= 30) return;
            const x = JSON.parse(JSON.stringify(edStyle)); x.name = (edStyle.name + ' (copia)').slice(0, 30); x.id = newStyleId(x.name);
            stylesDraft.push(x); edStyle = x; styleChanged();
        });
        $('btn-style-del').addEventListener('click', async () => {
            if (!edStyle) return;
            if (!await askConfirm(`¿Borrar el estilo "${edStyle.name}"? Los rangos y las donaciones grandes que lo usan quedan sin estilo.`)) return;
            const id = edStyle.id;
            stylesDraft = stylesDraft.filter(x => x.id !== id);
            ranksDraft.forEach(r => { if (r.style === id) r.style = ''; });
            if ($('cfg-fx-style').value === id) fillStyleSelect($('cfg-fx-style'), '');
            if ($('cfg-feat-style') && $('cfg-feat-style').value === id) fillStyleSelect($('cfg-feat-style'), '');
            edStyle = stylesDraft[0] || null; styleChanged();
        });
        $('style-name').addEventListener('input', () => {
            if (!edStyle) return;
            edStyle.name = $('style-name').value.replace(/[<>]/g, '').slice(0, 30) || 'Estilo';
            setSettingsDirty(true);
            const it = document.querySelector(`[data-pick-style="${edStyle.id}"]`); if (it) it.textContent = edStyle.name;
        });
        $('style-parts').addEventListener('click', (e) => { const t = e.target.closest('[data-part]'); if (t) { edPart = t.dataset.part; renderStyleEditor(); } });
        $('style-tiles').addEventListener('click', (e) => {
            const t = e.target.closest('[data-tile-fx]'); if (!t || !edStyle) return;
            const fx = t.dataset.tileFx;
            if (fx === 'none') delete edStyle.parts[edPart];
            else {
                const old = edStyle.parts[edPart];
                edStyle.parts[edPart] = { fx, c1: old ? old.c1 : '#FFD700', c2: old ? old.c2 : '#FF4D00', gi: old ? old.gi : 1, sp: old ? old.sp : 1 };
            }
            styleChanged();
        });
        const live = (k, conv) => (e) => {
            const p = edStyle && edStyle.parts[edPart]; if (!p) return;
            p[k] = conv(e.target.value);
            setSettingsDirty(true);
            $('style-preview').innerHTML = stylePreviewHTML(edStyle);
            if (k === 'gi') $('lbl-style-gi').textContent = p.gi.toFixed(1) + '×';
            if (k === 'sp') $('lbl-style-sp').textContent = p.sp.toFixed(1) + '×';
            if (k === 'c1' || k === 'c2') $('style-tiles').innerHTML = PART_FX[edPart].map(fx => tileHTML(edPart, fx, p)).join('');
        };
        $('style-c1').addEventListener('input', live('c1', v => HEX_RE.test(v) ? v : '#FFD700'));
        $('style-c2').addEventListener('input', live('c2', v => HEX_RE.test(v) ? v : '#FF4D00'));
        $('style-gi').addEventListener('input', live('gi', v => Math.min(2.5, Math.max(0.3, parseFloat(v) || 1))));
        $('style-sp').addEventListener('input', live('sp', v => Math.min(2.5, Math.max(0.3, parseFloat(v) || 1))));
    }
    initStyleEditor();

    // ==========================================================================
    // MODO TRANSPARENTE REAL: conexión con OBS Studio (obs-websocket, viene con OBS 28 o más nuevo)
    // La app le manda a una fuente de navegador de OBS lo mismo que a la ventana "Modo OBS".
    // Todo queda dentro de la PC (127.0.0.1): no pasa por internet.
    // ==========================================================================
    var lastObsStylePayload = null, wsGoal = null;
    var obsWs = { sock: null, ready: false, reqId: 0, pending: {}, retry: null, sentIcons: new Set(), authFailed: false };
    var sdRelay = { sock: null, ready: false, info: null, retry: null, sentIcons: new Set() };
    function obsWsCfg() {
        const st = state.settings;
        return { on: !!st.obsWsEnabled, port: Math.min(65535, Math.max(1, parseInt(st.obsWsPort) || 4455)), pw: String(st.obsWsPassword || '') };
    }
    async function sha256b64(text) {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        return btoa(String.fromCharCode(...new Uint8Array(buf)));
    }
    function obsWsStatus(kind, text) {
        const el = $('obsws-status');
        if (el) { el.className = 'conn-status obsws-status ' + kind; el.innerHTML = `<span class="status-dot"></span> ${escapeHTML(text)}`; }
        const add = $('btn-obsws-add'); if (add) add.disabled = kind !== 'ok';
    }
    function obsWsRequest(type, data) {
        return new Promise((resolve, reject) => {
            if (!obsWs.ready || !obsWs.sock) { reject(new Error('sin conexión')); return; }
            const id = 'sd' + (++obsWs.reqId);
            obsWs.pending[id] = { resolve, reject, t: setTimeout(() => { delete obsWs.pending[id]; reject(new Error('sin respuesta')); }, 8000) };
            obsWs.sock.send(JSON.stringify({ op: 6, d: { requestType: type, requestId: id, requestData: data || {} } }));
        });
    }
    // A dónde va lo de la fuente de navegador: OBS por obs-websocket y/o el servidor interno de la app (versión 2)
    function linkTargets(only) {
        const t = [];
        if (obsWs && obsWs.ready && only !== 'relay') t.push({ sent: obsWs.sentIcons, send: env => obsWsRequest('BroadcastCustomEvent', { eventData: env }).catch(() => {}) });
        if (typeof sdRelay !== 'undefined' && sdRelay && sdRelay.ready && only !== 'obs') t.push({ sent: sdRelay.sentIcons, send: env => { try { sdRelay.sock.send(JSON.stringify(env)); } catch (e) {} return Promise.resolve(); } });
        return t;
    }
    // Lo que va para la fuente de navegador (se ignora si no hay conexión)
    function obsWsSend(msg, only) {
        if (!msg) return;
        const targets = linkTargets(only);
        if (!targets.length) return;
        const icons = [];
        if (msg.type === 'NEW_DONATION' && msg.data && msg.data.rank) icons.push(msg.data.rank.icon);
        if (msg.type === 'UPDATE_ALERTS' && msg.data && Array.isArray(msg.data.items)) msg.data.items.forEach(it => it.rank && icons.push(it.rank.icon));
        targets.forEach(tp => {
            // Las imágenes propias de los rangos viajan una vez por conexión (la fuente no ve los archivos de la app)
            const sendIcon = (icon) => {
                const m = /^img:([a-z0-9]{6,24})$/.exec(icon || '');
                if (!m || tp.sent.has(m[1]) || !window.SDStore) return Promise.resolve();
                tp.sent.add(m[1]);
                return SDStore.get('icon:' + m[1]).then(b => b && blobToBase64(b).then(data =>
                    tp.send({ sd: 1, from: 'panel', msg: { type: 'ICON', id: m[1], mime: b.type, data } }))).catch(() => {});
            };
            // La imagen o GIF de fondo también viaja una vez por conexión (y cada vez que cambiás de imagen)
            const sendBg = () => {
                const bg = msg.type === 'STYLE_UPDATE' && msg.data && msg.data.obsBg;
                if (!bg || bg.type !== 'image' || !window.SDStore || tp.sent.has('bg:' + bg.ver)) return Promise.resolve();
                tp.sent.add('bg:' + bg.ver);
                return SDStore.get('obsBg').then(b => b && /^image\/(png|gif|webp|jpeg)$/.test(b.type) && blobToBase64(b).then(data =>
                    tp.send({ sd: 1, from: 'panel', msg: { type: 'BG_IMAGE', ver: bg.ver, mime: b.type, data } }))).catch(() => {});
            };
            // Las imágenes de las tarjetas (esquina y fondo) también viajan una vez por conexión
            const sendCard = (slot) => {
                const c = msg.type === 'STYLE_UPDATE' && msg.data && msg.data.card;
                if (!c || !window.SDStore) return Promise.resolve();
                const on = slot === 'corner' ? c.corner : c.bg, ver = slot === 'corner' ? c.cornerVer : c.bgVer;
                if (!on || !ver || tp.sent.has('card:' + slot + ver)) return Promise.resolve();
                tp.sent.add('card:' + slot + ver);
                return SDStore.get(slot === 'corner' ? 'cardCorner' : 'cardBg').then(b => b && /^image\/(png|gif|webp|jpeg)$/.test(b.type) && blobToBase64(b).then(data =>
                    tp.send({ sd: 1, from: 'panel', msg: { type: 'CARD_IMAGE', slot, ver, mime: b.type, data } }))).catch(() => {});
            };
            Promise.all(icons.map(sendIcon).concat(sendBg(), sendCard('corner'), sendCard('bg'))).then(() => tp.send({ sd: 1, from: 'panel', msg }));
        });
    }
    // Manda a la fuente todo lo que tiene que mostrar ahora (al conectar o cuando la fuente recién arranca)
    function obsWsSyncAll(only) {
        if (!linkTargets(only).length) return;
        obsWsSend({ type: 'RESET' }, only);
        if (lastObsStylePayload) obsWsSend({ type: 'STYLE_UPDATE', data: lastObsStylePayload }, only);
        if (wsGoal) obsWsSend({ type: 'GOAL_UPDATE', data: wsGoal }, only);
        if (wsSummary) obsWsSend(wsSummary, only);
        if (state.obsFocusId) setTimeout(() => obsWsSend({ type: 'FOCUS_ALERT', id: state.obsFocusId }, only), 400); // la destacada, también en la fuente que recién se conecta
        state.donations.filter(d => !d.isRead && !d.holdUntil && (!belowMin(d, state.settings.obsMinAmount) || isFeatured(d))).reverse()
            .forEach(d => obsWsSend({ type: 'NEW_DONATION', data: Object.assign(overlayPayload(d), belowMin(d, state.settings.obsMinAmount) ? { featOnly: true } : {}) }, only));
        if (obsFilterShared) obsWsSend(Object.assign({ type: 'SET_FILTER' }, obsFilterShared), only);
    }
    function obsWsClose() {
        clearTimeout(obsWs.retry); obsWs.retry = null;
        obsWs.ready = false;
        if (obsWs.sock) { try { obsWs.sock.onclose = null; obsWs.sock.close(); } catch (e) {} obsWs.sock = null; }
    }
    function obsWsConnect() {
        obsWsClose();
        const c = obsWsCfg();
        if (!c.on) { obsWsStatus('off', 'Apagado'); return; }
        obsWsStatus('wait', 'Conectando con OBS…');
        let sock;
        try { sock = new WebSocket('ws://127.0.0.1:' + c.port); } catch (e) { obsWsStatus('err', 'No se pudo conectar'); return; }
        obsWs.sock = sock;
        sock.onmessage = async (ev) => {
            let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
            if (m.op === 0) { // Hello
                const d = { rpcVersion: 1, eventSubscriptions: 1 }; // 1 = eventos generales (incluye los avisos propios)
                if (m.d && m.d.authentication) {
                    if (!c.pw) { obsWsStatus('err', 'OBS pide contraseña: pegala acá'); obsWs.authFailed = true; sock.close(); return; }
                    const secret = await sha256b64(c.pw + m.d.authentication.salt);
                    d.authentication = await sha256b64(secret + m.d.authentication.challenge);
                }
                sock.send(JSON.stringify({ op: 1, d }));
            } else if (m.op === 2) { // Identified
                obsWs.ready = true; obsWs.authFailed = false; obsWs.sentIcons = new Set();
                let ver = '';
                try { const r = await obsWsRequest('GetVersion'); ver = r && r.obsVersion ? ' (OBS ' + r.obsVersion + ')' : ''; } catch (e) {}
                obsWsStatus('ok', 'Conectado' + ver);
                obsWsSyncAll('obs');
            } else if (m.op === 5 && m.d && m.d.eventType === 'CustomEvent') {
                const e = m.d.eventData || {};
                if (e.sd !== 1 || e.from !== 'obs' || !e.msg) return;
                handleFromSource(e.msg, 'obs');
            } else if (m.op === 7 && m.d) { // respuesta a un pedido
                const p = obsWs.pending[m.d.requestId];
                if (!p) return;
                clearTimeout(p.t); delete obsWs.pending[m.d.requestId];
                if (m.d.requestStatus && m.d.requestStatus.result) p.resolve(m.d.responseData || {});
                else p.reject(Object.assign(new Error((m.d.requestStatus && m.d.requestStatus.comment) || 'error'), { code: m.d.requestStatus && m.d.requestStatus.code }));
            }
        };
        sock.onclose = (ev) => {
            obsWs.ready = false; obsWs.sock = null;
            if (!obsWsCfg().on) return;
            if (ev.code === 4009) { obsWs.authFailed = true; obsWsStatus('err', 'Contraseña incorrecta'); $('obsws-help').classList.remove('hidden'); }
            else if (!obsWs.authFailed) obsWsStatus('wait', 'OBS no responde: ¿está abierto y con el servidor WebSocket activado?');
            obsWs.retry = setTimeout(obsWsConnect, obsWs.authFailed ? 20000 : 5000);
        };
        sock.onerror = () => {};
    }
    // Lo que manda la fuente de navegador (por OBS o por el servidor interno)
    function handleFromSource(msg, via) {
        if (msg.type === 'ALIVE') { noteObsAlive(via); return; }
        if (msg.type === 'HELLO') {
            noteObsAlive(via);
            if (via === 'obs') obsWs.sentIcons = new Set(); else sdRelay.sentIcons = new Set();
            obsWsSyncAll(via);
        } else if (msg.type === 'MARK_READ' && typeof msg.id === 'string') markReadFromObs(msg.id.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80) || 'x');
        else if (msg.type === 'FILTER') shareObsFilter(msg, 'link');
    }
    // Filtro de plataforma y orden de OBS: el que se elige en una pantalla (ventana "Modo OBS" o fuente por link) vale para todas
    var obsFilterShared = null;
    try { const f = JSON.parse(localStorage.getItem('sd_obs_filter') || 'null'); if (f && typeof f.key === 'string') obsFilterShared = f; } catch (e) {}
    function shareObsFilter(m, from) {
        const key = ['all', 'ceneka', 'youtube', 'twitch', 'kick'].includes(m && m.key) ? m.key : null;
        if (!key) return;
        const sort = ['newest', 'oldest', 'highest', 'lowest'].includes(m.sort) ? m.sort : (m.old === true ? 'oldest' : 'newest');
        const min = from === 'panel' ? Math.max(0, parseFloat(m.min) || 0) : (obsFilterShared && obsFilterShared.min) || 0;
        const keys = from === 'panel' ? (Array.isArray(m.keys) && m.keys.length ? m.keys : null) : (obsFilterShared && obsFilterShared.keys) || null;
        obsFilterShared = { keys, key, old: sort === 'oldest', sort: from === 'panel' ? sort : (m.old === true ? 'oldest' : 'newest'), min, lock: (from === 'panel' && key !== 'all') || !!(obsFilterShared && obsFilterShared.lock && from !== 'panel') };
        // Con "Replicar en OBS" prendido, lo que se elige en OBS también se ve en el panel
        if (from !== 'panel' && mirrorActive()) {
            const sel = els.selectPlatform;
            if (sel && [...sel.options].some(o => o.value === key)) { sel.value = key; state.filter.platform = key; }
            els.selectSort.value = m.old === true ? 'oldest' : 'newest'; state.filter.sort = els.selectSort.value;
            render();
        }
        try { localStorage.setItem('sd_obs_filter', JSON.stringify(obsFilterShared)); } catch (e) {}
        const out = Object.assign({ type: 'SET_FILTER' }, obsFilterShared);
        obsWsSend(out);
        if (from !== 'window') overlayPost(out); else overlayPost(out, true);
    }
    function obsSourceUrl(feat) {
        const z = feat ? '&zona=destacadas' : '';
        // Versión 2: la fuente la sirve la propia app (no lleva la contraseña de OBS)
        if (sdRelay.info) return 'http://127.0.0.1:' + sdRelay.info.port + '/obs.html#relay=' + sdRelay.info.port + '&k=' + sdRelay.info.token + z;
        const c = obsWsCfg();
        const base = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '') + 'obs.html';
        return base + '#ws=' + c.port + (c.pw ? '&k=' + encodeURIComponent(c.pw) : '') + z;
    }
    async function obsWsAddSource(feat) {
        feat = feat === true;
        const name = feat ? 'StreamDonations Destacadas' : 'StreamDonations';
        const url = obsSourceUrl(feat);
        try {
            const sc = await obsWsRequest('GetCurrentProgramScene');
            const sceneName = sc.currentProgramSceneName || sc.sceneName;
            const sz = obsSourceSize();
            const settings = { is_local_file: false, url, width: sz.w, height: sz.h, css: '', shutdown: false, restart_when_active: false, reroute_audio: false };
            try {
                await obsWsRequest('CreateInput', { sceneName, inputName: name, inputKind: 'browser_source', inputSettings: settings, sceneItemEnabled: true });
                showToast(`Listo: agregué la fuente "${name}" a la escena "${escapeHTML(sceneName)}". Acomodala y achicala en OBS como quieras.`, 'success');
            } catch (e) {
                if (e.code === 601) { // ya existe: se actualiza el link y la medida (por si cambió el ancho de las tarjetas)
                    await obsWsRequest('SetInputSettings', { inputName: name, inputSettings: { is_local_file: false, url, width: sz.w, height: sz.h } });
                    showToast(`La fuente "${name}" ya estaba en OBS: le actualicé el link y la medida (${sz.w} × ${sz.h}).`, 'success');
                } else throw e;
            }
        } catch (e) {
            showToast('No pude crear la fuente en OBS (' + escapeHTML(e.message || 'error') + '). Usá "Copiar link de la fuente" y agregala a mano.', 'warning');
        }
    }
    function initObsWs() {
        const pw = $('cfg-obsws-pw');
        $('cfg-obsws-enabled').addEventListener('change', () => { $('obsws-box').classList.toggle('hidden', !$('cfg-obsws-enabled').checked); });
        $('btn-obsws-eye').addEventListener('click', () => { pw.type = pw.type === 'password' ? 'text' : 'password'; });
        $('btn-obsws-help').addEventListener('click', () => {
            const open = $('obsws-help').classList.toggle('hidden') === false;
            $('btn-obsws-help').setAttribute('aria-expanded', String(open));
        });
        // "Conectar" aplica en el momento (no hace falta "Guardar cambios")
        $('btn-obsws-connect').addEventListener('click', () => {
            state.settings.obsWsEnabled = true;
            $('cfg-obsws-enabled').checked = true;
            state.settings.obsWsPort = Math.min(65535, Math.max(1, parseInt($('cfg-obsws-port').value) || 4455));
            state.settings.obsWsPassword = pw.value.slice(0, 200);
            persistSettings();
            obsWs.authFailed = false;
            obsWsConnect();
        });
        $('btn-obsws-add').addEventListener('click', () => obsWsAddSource());
        // Fuente "Destacadas"
        $('btn-feat-copy').addEventListener('click', () => {
            if (TAURI && !sdRelay.info) { showToast('El servidor interno todavía no arrancó', 'warning'); return; }
            const url = obsSourceUrl(true);
            (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(
                () => { const sz = obsSourceSize(); showToast(`Link de Destacadas copiado. En OBS: Fuentes → + → Navegador → pegalo en URL (ancho ${sz.w}, alto ${sz.h}). No lo muestres en pantalla: lleva tu clave.`, 'success'); },
                () => prompt('Copiá el link:', url));
        });
        $('btn-feat-add').addEventListener('click', () => {
            if (!obsWs.ready) { showToast('Primero conectá la app con OBS (OBS → Automático con OBS), o usá "Copiar link".', 'warning'); return; }
            obsWsAddSource(true);
        });
        $('btn-obsws-copy').addEventListener('click', () => {
            const url = obsSourceUrl();
            (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(
                () => showToast('Link copiado. En OBS: + → Navegador → destildá "Archivo local" y pegalo en URL.', 'success'),
                () => prompt('Copiá el link:', url));
        });
        if (obsWsCfg().on) obsWsConnect(); else obsWsStatus('off', 'Apagado');
    }
    initObsWs();

    // ==========================================================================
    // VERSIÓN 2 (Tauri): servidor interno para la fuente de OBS/Streamlabs, bandeja, atajos globales,
    // arranque con Windows y traer los datos de la versión anterior (la que abría Chrome)
    // ==========================================================================
    function relayStatus(kind, text) {
        const el = $('relay-status');
        if (el) { el.className = 'conn-status obsws-status ' + kind; el.innerHTML = `<span class="status-dot"></span> ${escapeHTML(text)}`; }
    }
    function relayConnect() {
        if (!TAURI) return;
        clearTimeout(sdRelay.retry);
        const go = (info) => {
            if (!info || !info.port || !/^[0-9a-f]{24,64}$/.test(info.token || '')) { relayStatus('err', 'No arrancó el servidor interno: reiniciá la app'); return; }
            sdRelay.info = info;
            if (info.moved && !sdRelay.warned) { sdRelay.warned = true; showToast('⚠️ El puerto de la fuente de OBS está ocupado: el link pegado en OBS no va a andar. Cerrá el otro programa y reiniciá StreamDonations.', 'warning'); }
            let sock;
            try { sock = new WebSocket('ws://127.0.0.1:' + info.port + '/ws?k=' + info.token); } catch (e) { sdRelay.retry = setTimeout(relayConnect, 4000); return; }
            sdRelay.sock = sock;
            sock.onopen = () => { sdRelay.ready = true; sdRelay.sentIcons = new Set(); if (info.moved) relayStatus('err', 'Puerto ocupado: cerrá el otro programa y reiniciá la app'); else relayStatus('ok', 'Listo: la fuente se actualiza sola'); obsWsSyncAll('relay'); };
            sock.onmessage = (ev) => {
                let e; try { e = JSON.parse(ev.data); } catch (x) { return; }
                if (!e || e.sd !== 1 || !e.msg || typeof e.msg.type !== 'string') return;
                if (e.from === 'obs') handleFromSource(e.msg, 'relay');
                else if (e.from === 'migrar') handleMigration(e.msg);
            };
            sock.onclose = () => { sdRelay.ready = false; sdRelay.sock = null; relayStatus('wait', 'Reconectando…'); sdRelay.retry = setTimeout(relayConnect, 3000); };
            sock.onerror = () => {};
        };
        if (sdRelay.info) go(sdRelay.info);
        else TAURI.core.invoke('relay_info').then(go).catch(() => relayStatus('err', 'No arrancó el servidor interno: reiniciá la app'));
    }
    function relaySend(env) { if (sdRelay.ready) try { sdRelay.sock.send(JSON.stringify(env)); } catch (e) {} }

    // Atajos globales: Ctrl+Alt + la misma letra (y Ctrl+Alt+N para leer la siguiente)
    const GLOBAL_KEYS = { 'CommandOrControl+Alt+N': 'next', 'CommandOrControl+Alt+R': 'repeat', 'CommandOrControl+Alt+M': 'mark',
        'CommandOrControl+Alt+S': 'stop', 'CommandOrControl+Alt+V': 'voice', 'CommandOrControl+Alt+B': 'sound', 'CommandOrControl+Alt+X': 'panic' };
    let globalKeysOn = false;
    function applyGlobalHotkeys() {
        if (!TAURI || !TAURI.globalShortcut) return;
        const want = !!state.settings.globalHotkeys;
        if (want === globalKeysOn) return;
        globalKeysOn = want;
        const gs = TAURI.globalShortcut;
        if (!want) { gs.unregisterAll().catch(() => {}); return; }
        gs.register(Object.keys(GLOBAL_KEYS), (ev) => {
            if (ev && ev.state && ev.state !== 'Pressed') return;
            const k = GLOBAL_KEYS[ev && ev.shortcut] || GLOBAL_KEYS[Object.keys(GLOBAL_KEYS).find(x => x.toLowerCase().replace('commandorcontrol', 'control') === String(ev && ev.shortcut).toLowerCase())];
            if (k) hotkeyAction(k);
        }).catch(() => { globalKeysOn = false; showToast('Algún atajo Ctrl+Alt ya lo usa otro programa: no se pudieron activar todos', 'warning'); });
    }
    function applyTauriSettings() {
        if (!TAURI) return;
        TAURI.core.invoke('set_close_to_tray', { on: !!state.settings.closeToTray }).catch(() => {});
        applyGlobalHotkeys();
    }

    // ---- Traer los datos de la versión anterior ----
    let migrationWaiting = false, migrationTimer = null;
    function startMigration() {
        if (!TAURI) return;
        migrationWaiting = true;
        clearTimeout(migrationTimer);
        migrationTimer = setTimeout(() => {
            if (!migrationWaiting) return;
            migrationWaiting = false;
            showToast('No llegaron los datos. Probá otra vez desde Opciones → Historial, o abrí la versión anterior y usá "Exportar copia completa".', 'warning');
        }, 45000);
        const go = () => TAURI.core.invoke('legacy_migrate').then(
            () => showToast('Trayendo tus datos de la versión anterior… (se abre una ventanita un momento)', 'info'),
            (err) => { migrationWaiting = false; showToast('No se pudieron traer los datos: ' + escapeHTML(String(err)), 'warning'); });
        if (sdRelay.ready) go(); else { relayConnect(); setTimeout(go, 1200); }
    }
    function handleMigration(msg) {
        if (msg.type !== 'MIGRATION' || !migrationWaiting) return;
        migrationWaiting = false; clearTimeout(migrationTimer);
        const data = msg.data;
        try { localStorage.setItem('sd_legacy_done', '1'); } catch (e) {}
        if (!data || data.type !== 'full-backup' || !data.settings || typeof data.settings !== 'object') {
            relaySend({ sd: 1, from: 'panel', msg: { type: 'MIGRATION_OK', empty: true } });
            showToast('La versión anterior no tenía datos guardados para traer.', 'info');
            return;
        }
        relaySend({ sd: 1, from: 'panel', msg: { type: 'MIGRATION_OK' } });
        applyFullBackup(data);
    }
    function maybeOfferMigration() {
        if (!TAURI) return;
        let done = false; try { done = localStorage.getItem('sd_legacy_done') === '1'; } catch (e) {}
        TAURI.core.invoke('legacy_info').then(async info => {
            if (!info || !info.found) return;
            const row = $('legacy-row'); if (row) row.classList.remove('hidden');
            if (done || HAD_SETTINGS) return;
            if (!info.chrome) { showToast('Encontré datos de la versión anterior, pero no encontré Google Chrome para abrirlos. Abrí la versión vieja y usá "Exportar copia completa".', 'warning'); return; }
            if (await askConfirm('Encontré tus datos de la versión anterior de StreamDonations (la que usaba Google Chrome): tus conexiones, opciones, rangos e historial.\n\n¿Los traigo a esta versión? Se abre una ventanita un momento y se cierra sola.')) startMigration();
            else { try { localStorage.setItem('sd_legacy_done', '1'); } catch (e) {} }
        }).catch(() => {});
    }

    // ---- Voz Daniela (Piper): bajar, probar y quitar ----
    function vozUi(text, kind) {
        const el = $('voz-status');
        el.className = 'conn-status obsws-status ' + kind;
        el.innerHTML = `<span class="status-dot"></span> ${escapeHTML(text)}`;
    }
    function vozSetReady(on) {
        vozReady = !!on;
        try { localStorage.setItem('sd_voz_ok', on ? '1' : '0'); } catch (e) {}
        refreshLocalVoices();
        const sel = $('cfg-voice'), cur = sel && sel.value ? sel.value : (state.settings.voiceName || '');
        populateVoices(cur);
    }
    function refreshVoz() {
        return TAURI.core.invoke('voz_status').then(st => {
            if (!st || !st.supported) return;
            $('voz-box').classList.remove('hidden');
            vozSetReady(st.installed);
            $('btn-voz-install').classList.toggle('hidden', st.installed);
            $('btn-voz-install').disabled = !!st.installing;
            $('btn-voz-test').classList.toggle('hidden', !st.installed);
            $('btn-voz-remove').classList.toggle('hidden', !st.installed);
            if (st.installing) vozUi('Bajando…', 'wait');
            else vozUi(st.installed ? 'Lista para usar' : 'No está bajada', st.installed ? 'ok' : 'off');
        }).catch(() => {});
    }
    // Arma una frase de unos 5 segundos y compara cuánto tardó con lo que dura
    function vozSpeedTest() {
        const btn = $('btn-voz-test');
        btn.disabled = true;
        vozUi('Probando…', 'wait');
        const text = 'Juan ha enviado cinco mil pesos. Aguante el stream, sos un genio, saludos desde Córdoba.';
        const once = () => { const t0 = performance.now(); return TAURI.core.invoke('voz_synth', { text, lengthScale: 1 }).then(buf => ({ ms: performance.now() - t0, secs: (buf.byteLength - 44) / 44100, buf })); };
        return once().then(() => once()).then(r => {
            const ratio = r.ms / 1000 / r.secs;
            const a = new Audio(URL.createObjectURL(new Blob([r.buf], { type: 'audio/wav' })));
            a.volume = clampNum(state.settings.voiceVolume, 0, 1, 1);
            a.play().catch(() => {});
            if (ratio < 0.6) { vozUi('Tu PC la maneja muy bien', 'ok'); showToast('La voz Daniela anda muy bien en esta PC. Elegila en "Voz" y tocá Guardar cambios.', 'success'); }
            else if (ratio < 1) { vozUi('Tu PC la maneja, justo', 'ok'); showToast('La voz Daniela anda, aunque justa. Si en vivo notás demora, usá la voz de Windows.', 'info'); }
            else { vozUi('Tu PC es lenta para esta voz', 'err'); showToast('Esta PC tarda más en armar la voz de lo que dura: te conviene seguir con la voz de Windows.', 'warning'); }
        }).catch(err => { vozUi('No arrancó', 'err'); showToast('La voz Daniela no arrancó: ' + escapeHTML(String(err)).slice(0, 200), 'warning'); })
            .finally(() => { btn.disabled = false; });
    }
    function initVoz() {
        const bar = $('voz-bar'), fill = $('voz-bar-fill');
        TAURI.event.listen('voz-progress', ev => {
            const p = ev.payload || {};
            bar.classList.remove('hidden');
            const pct = p.total ? Math.min(100, Math.round(p.done / p.total * 100)) : 0;
            fill.style.width = pct + '%';
            vozUi(`Bajando… ${pct}% (${Math.round((p.done || 0) / 1048576)} de ${Math.round((p.total || 0) / 1048576)} MB)`, 'wait');
        });
        TAURI.event.listen('voz-installed', ev => {
            bar.classList.add('hidden');
            if (ev.payload) { showToast('No se pudo bajar la voz: ' + escapeHTML(String(ev.payload)).slice(0, 200), 'warning'); refreshVoz(); return; }
            refreshVoz().then(() => {
                const sel = $('cfg-voice'); if (sel) sel.value = 'local:daniela';
                showToast('Voz Daniela lista. Ahora pruebo si tu PC la aguanta…', 'success');
                vozSpeedTest();
            });
        });
        $('btn-voz-install').addEventListener('click', () => {
            $('btn-voz-install').disabled = true;
            vozUi('Empezando la descarga…', 'wait');
            TAURI.core.invoke('voz_install').catch(err => { $('btn-voz-install').disabled = false; showToast('No se pudo bajar la voz: ' + escapeHTML(String(err)), 'warning'); });
        });
        $('btn-voz-test').addEventListener('click', vozSpeedTest);
        $('btn-voz-remove').addEventListener('click', async () => {
            if (!await askConfirm('¿Quitar la voz Daniela de esta PC? Se libera el espacio y se vuelve a la voz de Windows. La podés volver a bajar cuando quieras.')) return;
            stopAllSpeech();
            TAURI.core.invoke('voz_remove').then(() => {
                if (isLocalVoice(state.settings.voiceName)) { state.settings.voiceName = ''; persistSettings(); }
                refreshVoz();
                showToast('Voz Daniela quitada', 'success');
            }, err => showToast('No se pudo quitar: ' + escapeHTML(String(err)), 'warning'));
        });
        refreshVoz().then(() => {
            // Con Daniela elegida, Piper se abre apenas arranca la app: así la primera donación no espera
            if (!vozReady || !isLocalVoice(state.settings.voiceName)) return;
            const rate = clampNum(state.settings.voiceRate, 0.5, 2, 1), pitch = clampNum(state.settings.voicePitch, 0.5, 1.5, 1);
            setTimeout(() => TAURI.core.invoke('voz_synth', { text: 'Hola.', lengthScale: Math.min(2.5, Math.max(0.4, pitch / rate)) }).catch(() => {}), 2500);
        });
    }

    function initTauri() {
        if (!TAURI) return;
        const copyRelay = () => {
            const url = obsSourceUrl();
            if (!sdRelay.info) { showToast('El servidor interno todavía no arrancó', 'warning'); return; }
            (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(
                () => { const sz = obsSourceSize(); showToast(`Link copiado. En OBS: Fuentes → + → Navegador → pegalo en URL (ancho ${sz.w}, alto ${sz.h}).`, 'success'); },
                () => prompt('Copiá el link:', url));
        };
        $('btn-relay-copy').addEventListener('click', copyRelay);
        $('cfg-autostart').addEventListener('change', (e) => {
            const on = e.target.checked;
            (on ? TAURI.autostart.enable() : TAURI.autostart.disable()).then(
                () => showToast(on ? 'StreamDonations se va a abrir sola al prender la PC' : 'Ya no se abre sola al prender la PC', 'success'),
                () => { e.target.checked = !on; showToast('No se pudo cambiar el arranque con Windows', 'warning'); });
        });
        $('btn-legacy-import').addEventListener('click', async () => {
            if (await askConfirm('¿Traer los datos de la versión anterior (la que usaba Google Chrome)?\n\nReemplaza la configuración y el historial de ahora.')) startMigration();
        });
        initVoz();
        relayStatus('wait', 'Arrancando…');
        relayConnect();
        applyTauriSettings();
        setTimeout(maybeOfferMigration, 1500);
    }
    initTauri();

    // Clics en tarjetas y en la base de datos (sin código dentro del HTML, así la página puede prohibir scripts sueltos)
    document.addEventListener('click', (e) => {
        const el = e.target.closest('[data-act]');
        if (!el) return;
        const id = el.dataset.id;
        switch (el.dataset.act) {
            case 'toggle-read': e.stopPropagation(); window.toggleReadState(id); break;
            case 'save': e.stopPropagation(); window.toggleSavedState(id); break;
            case 'release': e.stopPropagation(); releaseHold(id); break;
            case 'discard': e.stopPropagation(); { const d = state.donations.find(x => x.id === id); if (d && !d.isRead) window.toggleReadState(id); } releaseHold(id); break;
            case 'user': e.stopPropagation(); openUserMenu(id, el); break;
            case 'focus': if (!e.target.closest('.card-read-action, .msg-link')) window.openFocusModal(id); break;
            case 'db-toggle': window.dbToggleRead(id); break;
            case 'db-edit': window.dbEditChat(id); break;
            case 'db-delete': window.dbDeleteChat(id); break;
        }
    });

    // ==========================================================================
    // 2.4.0: OBS conectado, prueba rápida, primeros pasos, modo experto, estilos rápidos
    // ==========================================================================
    var obsAliveAt = 0;
    // Cuándo avisó por última vez la fuente de navegador (el "Link" o el modo automático), para mostrar "Conectado"
    let obsLinkAt = 0;
    function noteObsAlive(via) {
        obsAliveAt = Date.now();
        if (via) obsLinkAt = Date.now();
        try { if (localStorage.getItem('sd_obs_seen') !== '1') localStorage.setItem('sd_obs_seen', '1'); } catch (e) {}
        updateObsPill();
    }
    function updateObsPill() {
        const pill = $('obs-live-pill'); if (!pill) return;
        const ok = Date.now() - obsAliveAt < 13000;
        pill.classList.toggle('ok', ok); pill.classList.toggle('off', !ok);
        pill.title = ok ? 'OBS conectado: la fuente está recibiendo las donaciones' : 'OBS todavía no se conectó (o está cerrado). Tocá para ver cómo agregarlo.';
        if (!$('modal-guide').classList.contains('hidden')) renderGuide();
        // Estado en la tarjeta "Link" del menú OBS, igual que en Conexión
        const ls = $('obs-link-status');
        if (ls) {
            const on = Date.now() - obsLinkAt < 13000;
            ls.classList.toggle('connected', on);
            ls.querySelector('span').textContent = window.SDi18n ? window.SDi18n.t(on ? 'Conectado' : 'Sin conectar') : (on ? 'Conectado' : 'Sin conectar');
            ls.title = on ? (window.SDi18n ? window.SDi18n.t('OBS está recibiendo las donaciones por el link') : 'OBS está recibiendo las donaciones por el link') : '';
        }
    }
    setInterval(updateObsPill, 3000);
    $('obs-live-pill').addEventListener('click', () => openSettings('obs'));
    $('live-badge').addEventListener('click', () => { if (!connectionDetails().length || !connectionDetails().some(r => r.status === 'connected')) openSettings('conexion'); });
    // "En vivo": OBS conectado o una donación real en los últimos 20 minutos
    function isLiveNow() {
        if (Date.now() - obsAliveAt < 30000) return true;
        return state.donations.some(d => !d.isTest && Date.now() - (d.timestamp || 0) < 20 * 60000);
    }

    // ---- Cerrar la app sin querer: con Configuración abierta o en vivo, primero pregunta ----
    var closeGuardLast = null, closeLiveOff = false;
    function updateCloseGuard() {
        if (!TAURI) return;
        const settingsOpen = !els.modalSettings.classList.contains('hidden');
        const need = settingsOpen || (isLiveNow() && !closeLiveOff);
        if (need === closeGuardLast) return;
        closeGuardLast = need;
        TAURI.core.invoke('set_confirm_close', { on: need }).catch(() => { closeGuardLast = null; });
    }
    setInterval(updateCloseGuard, 5000);
    setTimeout(updateCloseGuard, 1500);
    function showCloseConfirm() {
        const settingsOpen = !els.modalSettings.classList.contains('hidden');
        $('close-confirm-text').textContent = settingsOpen
            ? T('Estás en Configuración. Si querías cerrar solo el menú, tocá "Cancelar" y usá la X de arriba a la derecha o "Volver al panel". Si cerrás la app, no llegan donaciones y OBS deja de mostrarlas.')
            : T('Mientras esté cerrada no llegan donaciones y OBS deja de mostrarlas.');
        $('close-confirm-never-row').classList.toggle('hidden', settingsOpen);
        $('close-confirm-never').checked = false;
        $('modal-close-confirm').classList.remove('hidden');
        setTimeout(() => $('btn-close-cancel').focus(), 30);
    }
    function closeConfirmDone(action) {
        if ($('close-confirm-never').checked) { closeLiveOff = true; closeGuardLast = null; updateCloseGuard(); }
        $('modal-close-confirm').classList.add('hidden');
        if (!TAURI) return;
        if (action === 'quit') TAURI.core.invoke('app_quit').catch(() => {});
        else if (action === 'tray') TAURI.core.invoke('app_hide').catch(() => {});
    }
    $('btn-close-cancel').addEventListener('click', () => closeConfirmDone('cancel'));
    $('btn-close-tray').addEventListener('click', () => closeConfirmDone('tray'));
    $('btn-close-quit').addEventListener('click', () => closeConfirmDone('quit'));
    $('modal-close-confirm').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeConfirmDone('cancel'); } }, true);
    if (TAURI && TAURI.event) TAURI.event.listen('close-confirm', showCloseConfirm).catch(() => {});
    window.__sdShowCloseConfirm = showCloseConfirm; // para probar sin Tauri
    // Conexión late suave mientras no haya ninguna clave cargada
    function updateConnAttention() {
        const tab = document.querySelector('#settings-nav .settings-tab[data-pane="conexion"]');
        if (tab) tab.classList.toggle('attention', !connectionDetails().length);
    }

    // ---- Prueba rápida ----
    function sendQuickTest() {
        const pk = activePlatforms()[0] || 'ceneka';
        addDonation({ platform: pk, nick: (window.SDi18n ? window.SDi18n.t('Donante de prueba') : 'Donante de prueba'), amount: 1000, currency: 'ARS', message: '¡Esto es una prueba! Si la ves en OBS, está todo listo.', isTest: true, quickTest: true });
        try { localStorage.setItem('sd_quicktest_done', '1'); } catch (e) {}
        if (!$('modal-guide').classList.contains('hidden')) renderGuide();
    }
    $('btn-quick-test').addEventListener('click', sendQuickTest);
    // Menú "Prueba a medida" al lado del frasquito: se prueba mirando el panel (no tapado por Configuración)
    (function testMenu() {
        const pop = $('test-pop'), caret = $('btn-test-menu');
        if (!pop || !caret) return;
        function place() {
            const r = caret.getBoundingClientRect();
            const w = Math.min(470, window.innerWidth - 24);
            pop.style.width = w + 'px';
            pop.style.left = Math.max(12, Math.min(window.innerWidth - w - 12, r.right - w)) + 'px';
            pop.style.top = (r.bottom + 8) + 'px';
        }
        function open() { pop.classList.toggle('tp-simple', !expertOn()); place(); pop.classList.remove('hidden'); caret.setAttribute('aria-expanded', 'true'); caret.classList.add('active'); }
        function close() { pop.classList.add('hidden'); caret.setAttribute('aria-expanded', 'false'); caret.classList.remove('active'); }
        window.closeTestMenu = close;
        caret.addEventListener('click', (e) => { e.stopPropagation(); pop.classList.contains('hidden') ? open() : close(); });
        $('btn-test-pop-close').addEventListener('click', close);
        document.addEventListener('mousedown', (e) => { if (!pop.classList.contains('hidden') && !pop.contains(e.target) && !caret.contains(e.target)) close(); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.classList.contains('hidden')) { close(); caret.focus(); } });
        window.addEventListener('resize', () => { if (!pop.classList.contains('hidden')) place(); });
    })();

    // ---- Primeros pasos ----
    function renderGuide() {
        let seen = false, tested = false;
        try { seen = localStorage.getItem('sd_obs_seen') === '1'; tested = localStorage.getItem('sd_quicktest_done') === '1'; } catch (e) {}
        const done = { 1: connectionDetails().length > 0, 2: seen || Date.now() - obsAliveAt < 13000, 3: tested };
        document.querySelectorAll('#modal-guide .guide-step').forEach(li => li.classList.toggle('done', !!done[li.dataset.step]));
    }
    function openGuide() { renderGuide(); $('modal-guide').classList.remove('hidden'); }
    function closeGuide() {
        $('modal-guide').classList.add('hidden');
        if ($('guide-never').checked) { try { localStorage.setItem('sd_guide_off', '1'); } catch (e) {} }
    }
    $('btn-close-guide').addEventListener('click', closeGuide);
    $('btn-guide-done').addEventListener('click', closeGuide);
    $('btn-open-guide').addEventListener('click', async () => { await requestCloseSettings(); if (els.modalSettings.classList.contains('hidden')) openGuide(); });
    $('modal-guide').addEventListener('click', (e) => {
        const b = e.target.closest('[data-guide]'); if (!b) return;
        if (b.dataset.guide === 'test') { sendQuickTest(); return; }
        $('modal-guide').classList.add('hidden');
        openSettings(b.dataset.guide);
        if (b.dataset.guide === 'conexion') {
            // Muestra dónde va la clave (StreamElements, el recomendado)
            setTimeout(() => {
                const add = $('btn-add-se'); if (!add) return;
                add.scrollIntoView({ behavior: 'smooth', block: 'center' });
                add.classList.remove('guide-point'); void add.offsetWidth; add.classList.add('guide-point');
                setTimeout(() => add.classList.remove('guide-point'), 5200);
            }, 250);
        }
    });
    // Se ofrece sola la primera vez (sin conexiones), cuando no hay otra ventana abierta
    function maybeShowGuide(tries) {
        let off = false; try { off = localStorage.getItem('sd_guide_off') === '1'; } catch (e) {}
        if (off || connectionDetails().length) return;
        const busy = ['tour', 'modal-update', 'modal-settings', 'modal-welcome'].some(id => $(id) && !$(id).classList.contains('hidden'));
        if (busy) { if ((tries || 0) < 120) setTimeout(() => maybeShowGuide((tries || 0) + 1), 2000); return; }
        openGuide();
    }
    setTimeout(maybeShowGuide, 4000);

    // ---- Cómo se va al marcarla leída ----
    function setExitChoice(v) {
        const g = $('exit-seg'); g.dataset.v = EXIT_TYPES.includes(v) ? v : 'fade';
        g.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === g.dataset.v));
    }
    $('exit-seg').addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]'); if (!b) return;
        setExitChoice(b.dataset.v); setSettingsDirty(true); sendObsStyle();
        if (dzSide !== 'obs') setDzSide('obs');
        // Lo muestra en la vista previa
        setTimeout(() => { const w = $('design-preview') && $('design-preview').contentWindow; try { w.postMessage({ type: 'PREVIEW_EXIT' }, '*'); } catch (err) {} }, 120);
    });

    // ---- 2.9.0: cómo aparece, ícono de leído, leer de a una e imágenes de las tarjetas ----
    function segSet(id, v, list, def) {
        const g = $(id); g.dataset.v = list.includes(v) ? v : def;
        g.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === g.dataset.v));
    }
    function cleanCardW(v) { if (v === 'full' || v === 'auto') return v; v = Number(v); return Number.isFinite(v) && v > 0 ? Math.min(1900, Math.max(300, Math.round(v / 10) * 10)) : 'auto'; }
    // Medida sugerida para la fuente de OBS según el ancho de las tarjetas
    function sizeFor(w) { return w === 'full' ? { w: 1920, h: 400 } : w === 'auto' ? { w: 600, h: 1000 } : { w: Math.max(600, w + 50), h: 1000 }; }
    function obsSourceSize() { return sizeFor(cleanCardW(state.settings.obsCardWidth)); }
    function cardWFromForm() { const m = $('cardw-seg').dataset.v || 'auto'; return m === 'custom' ? cleanCardW($('cfg-obs-cardw').value) : m; }
    function updateCardWForm() {
        const m = $('cardw-seg').dataset.v || 'auto';
        $('row-obs-cardw-px').classList.toggle('hidden', m !== 'custom');
        $('row-obs-cardw-align').classList.toggle('hidden', m === 'full');
        $('lbl-obs-cardw').textContent = $('cfg-obs-cardw').value + ' px';
        const w = cardWFromForm(), T = (t) => window.SDi18n ? window.SDi18n.t(t) : t, sz = sizeFor(w);
        $('cardw-tip').innerHTML = '<i class="fa-solid fa-circle-info"></i> ' + T('En OBS poné la fuente de navegador en') + ' <strong>' + sz.w + ' × ' + sz.h + '</strong>' + (w === 'full' ? ' ' + T('(o el ancho de tu escena y el alto que quieras para el banner).') : '.');
    }
    function cleanGap(v) { if (v === null || v === undefined || v === '') return null; v = Number(v); return Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : null; }
    function cleanCard(c) {
        c = c || {};
        const n = (v, a, b, d) => { if (v === undefined || v === null || v === '') return d; v = Number(v); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d; };
        return { corner: !!c.corner, cornerPos: c.cornerPos === 'left' ? 'left' : 'right', cornerSize: n(c.cornerSize, 30, 220, 90), cornerAlpha: n(c.cornerAlpha, 10, 100, 100),
            cornerX: n(c.cornerX, -150, 150, 0), cornerY: n(c.cornerY, -150, 150, 0), cornerLayer: c.cornerLayer === 'back' ? 'back' : 'front',
            cornerVer: Number(c.cornerVer) || 0, cornerName: String(c.cornerName || '').slice(0, 80),
            bg: !!c.bg, bgAlpha: n(c.bgAlpha, 5, 100, 100), bgDim: n(c.bgDim, 0, 90, 40), bgVer: Number(c.bgVer) || 0, bgName: String(c.bgName || '').slice(0, 80) };
    }
    function cardFromForm() {
        return cleanCard({ corner: $('cfg-card-corner').checked, cornerPos: $('corner-pos-seg').dataset.v, cornerX: $('cc-pad').dataset.x, cornerY: $('cc-pad').dataset.y, cornerLayer: $('corner-layer-seg').dataset.v, cornerSize: $('cfg-card-corner-size').value, cornerAlpha: $('cfg-card-corner-alpha').value,
            cornerVer: $('card-corner-name').dataset.ver, cornerName: $('card-corner-name').dataset.name,
            bg: $('cfg-card-bg').checked, bgAlpha: $('cfg-card-bg-alpha').value, bgDim: $('cfg-card-bg-dim').value, bgVer: $('card-bg-name').dataset.ver, bgName: $('card-bg-name').dataset.name });
    }
    function style29() {
        const st = state.settings;
        if (!els.modalSettings.classList.contains('hidden') && $('enter-seg').dataset.v) {
            return { enterFx: $('enter-seg').dataset.v, readIcon: $('readicon-seg').dataset.v || 'check', readMode: $('cfg-read-mode').checked, card: cardFromForm(), gap: $('cfg-obs-gap-auto').checked ? null : Number($('cfg-obs-gap').value), cardWidth: cardWFromForm(), cardAlign: $('cardalign-seg').dataset.v || 'center' };
        }
        return { enterFx: ENTER_TYPES.includes(st.obsEnter) ? st.obsEnter : 'pop', readIcon: st.readIcon === 'eye' ? 'eye' : 'check', readMode: st.readMode === true, card: cleanCard(st.obsCard), gap: cleanGap(st.obsGap), cardWidth: cleanCardW(st.obsCardWidth), cardAlign: ['left', 'right'].includes(st.obsCardAlign) ? st.obsCardAlign : 'center' };
    }
    function update29Form() {
        $('card-corner-opts').classList.toggle('hidden', !$('cfg-card-corner').checked);
        $('card-bg-opts').classList.toggle('hidden', !$('cfg-card-bg').checked);
        $('lbl-card-corner-size').textContent = $('cfg-card-corner-size').value + ' px';
        $('lbl-card-corner-alpha').textContent = $('cfg-card-corner-alpha').value + '%';
        $('lbl-card-bg-alpha').textContent = $('cfg-card-bg-alpha').value + '%';
        $('lbl-card-bg-dim').textContent = $('cfg-card-bg-dim').value + '%';
        $('lbl-obs-gap').textContent = $('cfg-obs-gap').value + ' px';
        $('cfg-obs-gap').disabled = $('cfg-obs-gap-auto').checked;
        const cx = Number($('cc-pad').dataset.x) || 0, cy = Number($('cc-pad').dataset.y) || 0;
        const T = (t) => window.SDi18n ? window.SDi18n.t(t) : t;
        const parts = [];
        if (cy < 0) parts.push(-cy + ' px ' + T('arriba')); if (cy > 0) parts.push(cy + ' px ' + T('abajo'));
        if (cx < 0) parts.push(-cx + ' px ' + T('a la izquierda')); if (cx > 0) parts.push(cx + ' px ' + T('a la derecha'));
        $('lbl-cc-pos').textContent = parts.length ? parts.join(' · ') : T('En la esquina');
    }
    function setCardName(el, name, ver) {
        el.dataset.ver = ver || 0; el.dataset.name = name || '';
        if (name) { el.textContent = name; el.setAttribute('data-no-i18n', ''); } else { el.removeAttribute('data-no-i18n'); el.textContent = window.SDi18n ? window.SDi18n.t('Sin imagen') : 'Sin imagen'; }
    }
    function load29Form(st) {
        const c = cleanCard(st.obsCard);
        segSet('enter-seg', st.obsEnter, ENTER_TYPES, 'pop');
        segSet('readicon-seg', st.readIcon, ['check', 'eye'], 'check');
        segSet('corner-pos-seg', c.cornerPos, ['left', 'right'], 'right');
        segSet('corner-layer-seg', c.cornerLayer, ['front', 'back'], 'front');
        $('cc-pad').dataset.x = c.cornerX; $('cc-pad').dataset.y = c.cornerY;
        const cw = cleanCardW(st.obsCardWidth);
        segSet('cardw-seg', typeof cw === 'number' ? 'custom' : cw, ['auto', 'custom', 'full'], 'auto');
        $('cfg-obs-cardw').value = typeof cw === 'number' ? cw : 550;
        segSet('cardalign-seg', st.obsCardAlign, ['left', 'center', 'right'], 'center');
        updateCardWForm();
        const gp = cleanGap(st.obsGap); $('cfg-obs-gap-auto').checked = gp === null; $('cfg-obs-gap').value = gp === null ? 14 : gp;
        $('cfg-card-corner').checked = c.corner; $('cfg-card-corner-size').value = c.cornerSize; $('cfg-card-corner-alpha').value = c.cornerAlpha;
        $('cfg-card-bg').checked = c.bg; $('cfg-card-bg-alpha').value = c.bgAlpha; $('cfg-card-bg-dim').value = c.bgDim;
        setCardName($('card-corner-name'), c.cornerName, c.cornerVer); setCardName($('card-bg-name'), c.bgName, c.bgVer);
        update29Form();
    }
    function save29Form(st) {
        st.obsEnter = ENTER_TYPES.includes($('enter-seg').dataset.v) ? $('enter-seg').dataset.v : 'pop';
        st.readIcon = $('readicon-seg').dataset.v === 'eye' ? 'eye' : 'check';
        st.obsGap = $('cfg-obs-gap-auto').checked ? null : cleanGap($('cfg-obs-gap').value);
        st.obsCardWidth = cardWFromForm(); st.obsCardAlign = $('cardalign-seg').dataset.v || 'center';
        applyObsSizeHints();
        st.obsCard = cardFromForm();
        applyReadIcon();
    }
    // ---- Contadores de arriba: normal / compacto / ocultos y tamaño ----
    function applyStatsLook() {
        const st = state.settings, box = document.querySelector('.stats-container');
        if (!box) return;
        const mode = ['normal', 'compact', 'hidden'].includes(st.statsMode) ? st.statsMode : 'normal';
        box.classList.toggle('stats-compact', mode === 'compact');
        box.classList.toggle('hidden', mode === 'hidden');
        const sz = Math.min(150, Math.max(70, Number(st.statsSize) || 100));
        box.style.zoom = sz === 100 ? '' : String(sz / 100);
    }
    function applyReadIcon() { document.documentElement.classList.toggle('read-eye', state.settings.readIcon === 'eye'); }
    applyReadIcon();
    applyStatsLook();
    { let rz = 0, wasNarrow = window.innerWidth <= 1240; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { const n = window.innerWidth <= 1240; if (n !== wasNarrow) { wasNarrow = n; updateStats(); } }, 150); }); }
    // Vista previa en vivo de los contadores (se confirma con "Guardar cambios")
    const statsDraft = () => { const st = state.settings, m = st.statsMode, z = st.statsSize; st.statsMode = $('stats-mode-seg').dataset.v || 'normal'; st.statsSize = Number($('cfg-stats-size').value) || 100; applyStatsLook(); updateStats(); st.statsMode = m; st.statsSize = z; };
    $('stats-mode-seg').addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]'); if (!b) return;
        segSet('stats-mode-seg', b.dataset.v, ['normal', 'compact', 'hidden'], 'normal');
        $('row-stats-size').classList.toggle('hidden', b.dataset.v === 'hidden');
        setSettingsDirty(true); statsDraft();
    });
    $('cfg-stats-size').addEventListener('input', () => { $('lbl-stats-size').textContent = $('cfg-stats-size').value + '%'; setSettingsDirty(true); statsDraft(); });
    function changed29() { update29Form(); updateCardWForm(); fitDesignPreview(); setSettingsDirty(true); sendObsStyle(); if (dzSide !== 'obs') setDzSide('obs'); }
    ['enter-seg', 'readicon-seg', 'corner-pos-seg', 'corner-layer-seg', 'cardw-seg', 'cardalign-seg'].forEach(id => $(id).addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]'); if (!b) return;
        segSet(id, b.dataset.v, Array.from($(id).querySelectorAll('button')).map(x => x.dataset.v), b.dataset.v);
        changed29();
        if (id === 'enter-seg') setTimeout(() => { const w = $('design-preview') && $('design-preview').contentWindow; try { w.postMessage({ type: 'PREVIEW_ENTER' }, '*'); } catch (err) {} }, 150);
    }));
    ['cfg-card-corner', 'cfg-card-bg', 'cfg-obs-gap-auto'].forEach(id => $(id).addEventListener('change', changed29));
    // Botoneras simples: sombra difuminada (marcan cambios sin guardar) y las del editor de diseños (se ven al instante)
    $('cfg-obs-showbtn').addEventListener('change', () => { setSettingsDirty(true); sendObsStyle(); });
    // Cómo se destaca la que leés: se ve en la vista previa (la segunda tarjeta de ejemplo queda destacada un momento)
    function hlPreview() {
        setSettingsDirty(true); sendObsStyle();
        if (dzSide !== 'obs') setDzSide('obs');
        const w = $('design-preview') && $('design-preview').contentWindow;
        setTimeout(() => { try { w.postMessage({ type: 'PREVIEW_HL' }, '*'); } catch (e) {} }, 150);
    }
    $('cfg-hl-dim').addEventListener('change', hlPreview);
    ['hl-blur-seg', 'hl-grow-seg'].forEach(id => $(id).addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]'); if (!b) return;
        segSet(id, b.dataset.v, Array.from($(id).querySelectorAll('button')).map(x => x.dataset.v), b.dataset.v);
        hlPreview();
    }));
    $('ack-seg').addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]'); if (!b) return;
        segSet('ack-seg', b.dataset.v, ['design', 'platform', 'white', 'off'], 'off');
        setSettingsDirty(true); sendObsStyle();
        if (dzSide !== 'obs') setDzSide('obs');
        setTimeout(() => { const w = $('design-preview') && $('design-preview').contentWindow; try { w.postMessage({ type: 'PREVIEW_EXIT' }, '*'); } catch (err) {} }, 120);
    });
    ['obs-smoke-seg', 'feat-smoke-seg', 'ce-bw', 'ce-rd'].forEach(id => { const g = $(id); if (g) g.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]'); if (!b) return;
        segSet(id, b.dataset.v, Array.from(g.querySelectorAll('button')).map(x => x.dataset.v), b.dataset.v);
        if (!id.startsWith('ce-')) setSettingsDirty(true);
    }); });
    $('cfg-obs-gap').addEventListener('input', changed29);
    $('cfg-obs-cardw').addEventListener('input', changed29);
    // Textos de ayuda con la medida que corresponde para la fuente de OBS
    function applyObsSizeHints() { const sz = obsSourceSize(); document.querySelectorAll('.obs-src-w').forEach(e => { e.textContent = sz.w; }); document.querySelectorAll('.obs-src-h').forEach(e => { e.textContent = sz.h; }); }
    applyObsSizeHints();
    ['cfg-card-corner-size', 'cfg-card-corner-alpha', 'cfg-card-bg-alpha', 'cfg-card-bg-dim'].forEach(id => $(id).addEventListener('input', changed29));
    // Achica y comprime la imagen al cargarla (así viaja rápido a OBS). Mantiene la transparencia.
    // Los GIF no se tocan, para no perder la animación.
    function shrinkImage(f, maxSide) {
        if (f.type === 'image/gif') return Promise.resolve(f);
        return new Promise((resolve) => {
            const url = URL.createObjectURL(f), img = new Image();
            img.onload = () => {
                URL.revokeObjectURL(url);
                const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
                const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
                const c = document.createElement('canvas'); c.width = w; c.height = h;
                const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, w, h);
                c.toBlob(b => resolve(b && b.size < f.size ? b : f), 'image/webp', 0.9);
            };
            img.onerror = () => { URL.revokeObjectURL(url); resolve(f); };
            img.src = url;
        });
    }
    function pickCardImage(input, key, nameEl, toggle, types, hint) {
        const f = input.files && input.files[0]; input.value = '';
        if (!f) return;
        if (!types.test(f.type)) { showToast(hint, 'warning'); return; }
        const isGif = f.type === 'image/gif';
        const max = isGif ? 4 : 30;
        if (f.size > max * 1024 * 1024) { showToast('La imagen pesa ' + (f.size / 1048576).toFixed(1) + ' MB. El máximo es ' + max + ' MB.', 'warning'); return; }
        // Esquina: hasta 480 px (se muestra a 220 como mucho). Fondo: hasta 1280 px.
        shrinkImage(f, key === 'cardCorner' ? 480 : 1280).then(img => draftPut(key, img))
            .then(() => { setCardName(nameEl, f.name, Date.now()); toggle.checked = true; changed29(); })
            .catch(() => showToast('No se pudo guardar la imagen', 'warning'));
    }
    // Flechas para correr la imagen de la esquina (mantener apretado la mueve seguido)
    (() => {
        const pad = $('cc-pad'); let rep = 0, wait = 0;
        const step = (b) => {
            if (b.dataset.reset) { pad.dataset.x = 0; pad.dataset.y = 0; }
            else {
                pad.dataset.x = Math.max(-150, Math.min(150, (Number(pad.dataset.x) || 0) + 5 * Number(b.dataset.dx)));
                pad.dataset.y = Math.max(-150, Math.min(150, (Number(pad.dataset.y) || 0) + 5 * Number(b.dataset.dy)));
            }
            changed29();
        };
        const stop = () => { clearTimeout(wait); clearInterval(rep); wait = rep = 0; };
        pad.addEventListener('pointerdown', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            e.preventDefault(); step(b);
            if (!b.dataset.reset) wait = setTimeout(() => { rep = setInterval(() => step(b), 70); }, 350);
        });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => pad.addEventListener(ev, stop));
        pad.addEventListener('keydown', (e) => { const b = e.target.closest('button'); if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); step(b); } });
    })();
    $('btn-card-corner-pick').addEventListener('click', () => $('card-corner-file').click());
    $('card-corner-file').addEventListener('change', () => pickCardImage($('card-corner-file'), 'cardCorner', $('card-corner-name'), $('cfg-card-corner'), /^image\/(png|gif|webp)$/, 'Elegí un PNG con fondo transparente (también sirve GIF o WEBP)'));
    $('btn-card-bg-pick').addEventListener('click', () => $('card-bg-file').click());
    $('card-bg-file').addEventListener('change', () => pickCardImage($('card-bg-file'), 'cardBg', $('card-bg-name'), $('cfg-card-bg'), /^image\/(png|gif|webp|jpeg)$/, 'Elegí una imagen (JPG, PNG, WEBP o GIF)'));

    // ---- Retraso y modo liviano en el formulario ----
    $('cfg-obs-delay-on').addEventListener('change', () => { $('row-obs-delay').classList.toggle('hidden', !$('cfg-obs-delay-on').checked); setSettingsDirty(true); });
    $('cfg-obs-delay').addEventListener('change', () => setSettingsDirty(true));
    $('cfg-lite').addEventListener('change', () => { setSettingsDirty(true); applyPanelFx(); sendObsStyle(); });

    // ---- Modo experto ----
    var EXIT_TYPES = ['fade', 'dissolve', 'explode', 'back', 'slide', 'fall', 'spin', 'burn', 'pixel', 'float'];
    const ADV_PANES = ['pantalla', 'datos', 'reset']; // Filtros queda siempre a la vista (ahí se desbloquean usuarios)
    const ADV_IDS = ['cfg-panel-card-color', 'cfg-panel-card-alpha', 'cfg-panel-pstyle', 'cfg-panel-head',
        'cfg-obs-card-color', 'cfg-obs-card-alpha', 'cfg-obs-textshadow', 'cfg-obs-hide-message', 'cfg-obs-accum',
        'cfg-obs-bg-front', 'cfg-big-sound-enabled'];
    (function markAdvanced() {
        ADV_PANES.forEach(p => { const t = document.querySelector(`#settings-nav .settings-tab[data-pane="${p}"]`); if (t) t.classList.add('adv-pane'); });
        ADV_IDS.forEach(id => { const el = $(id); const row = el && el.closest('.setting-row'); if (row) row.classList.add('adv'); });
        const big = $('big-sound-picker'); if (big) big.classList.add('adv');
        document.querySelectorAll('.layout-box').forEach(lay => { lay.classList.add('adv'); const sub = lay.previousElementSibling; if (sub && sub.classList.contains('pane-subtitle')) sub.classList.add('adv'); });
    })();
    function expertOn() { return state.settings.expertMode !== false; }
    function advancedActive() {
        const st = state.settings, out = [];
        if ((st.bannedWords || '').trim() || (st.blockedUsers || '').trim() || (st.minDisplayAmount || 0) > 0 || (st.obsMinAmount || 0) > 0 || (st.minTts || 0) > 100 || st.obsDelayOn) out.push('Filtros');
        if (st.fxEnabled || st.amtColorsEnabled || st.ranksEnabled) out.push('Destacar');
        return out;
    }
    function applyExpertMode() {
        const on = expertOn();
        $('cfg-expert').checked = on;
        els.modalSettings.classList.toggle('simple-mode', !on);
        // La flechita de "Prueba a medida" (al lado del frasquito) solo en modo experto
        { const c = $('btn-test-menu'); if (c) { c.classList.toggle('hidden', !on); if (!on && window.closeTestMenu) window.closeTestMenu(); } }
        // Si estabas en algo que ahora se oculta, vuelve a un lugar visible
        const cur = document.querySelector('#settings-nav .settings-tab.active');
        if (!on && cur && ADV_PANES.includes(cur.dataset.pane)) switchSettingsPane('conexion');
        if (!on && typeof dzSide !== 'undefined' && dzSide === 'destacar') setDzSide('panel');
        groupSettingRows();
        const act = on ? [] : advancedActive();
        const note = $('adv-active-note');
        note.classList.toggle('hidden', !act.length);
        if (act.length) note.innerHTML = `<i class="fa-solid fa-circle-info"></i> Tenés ajustes avanzados funcionando: <strong>${act.join(', ')}</strong>. Siguen activos aunque no se vean.<button type="button" id="adv-show">Ver todo</button>`;
        const b = $('adv-show'); if (b) b.onclick = () => { state.settings.expertMode = true; persistSettings(); applyExpertMode(); };
    }
    $('cfg-expert').addEventListener('change', () => { state.settings.expertMode = $('cfg-expert').checked; persistSettings(); applyExpertMode(); });
    // Primera vez con esta versión: a quien ya usaba la app se le deja todo a la vista; quien instala de cero arranca en simple
    if (state.settings.expertMode === undefined) {
        const existing = !!state.settings.tutorialDone || state.donations.length > 0 || connectionDetails().length > 0;
        state.settings.expertMode = existing;
        persistSettings();
    }
    { const c = $('btn-test-menu'); if (c) c.classList.toggle('hidden', !expertOn()); }

    // ---- Estilos rápidos ----
    const QUICK_STYLES = [
        { k: 'clasico', n: 'Clásico', d: 'Tarjeta de siempre, sin efecto', i: 'id-card', c: '#8B5CF6', design: 'tarjeta', fx: 'none' },
        { k: 'gamer', n: 'Gamer', d: 'HUD con brillitos', i: 'gamepad', c: '#22C55E', design: 'hud', fx: 'brillos' },
        { k: 'neon', n: 'Neón', d: 'Neón con luces de fondo', i: 'bolt', c: '#FF2E9A', design: 'neon', fx: 'bokeh' },
        { k: 'noticiero', n: 'Noticiero', d: 'Zócalo de TV, limpio', i: 'newspaper', c: '#0B4FB3', design: 'zocalo', fx: 'none' },
        { k: 'minimal', n: 'Minimalista', d: 'Solo texto, sin tarjeta', i: 'minus', c: '#9AA3B5', design: 'subtitulo', fx: 'none' },
        { k: 'divertido', n: 'Divertido', d: 'Calcomanía con papelitos', i: 'face-laugh-beam', c: '#F59E0B', design: 'sticker', fx: 'papelitos' }
    ];
    function currentQuickStyle() {
        const des = $('cfg-obs-design').value, fx = $('cfg-obs-bg-fx').value || 'none';
        const q = QUICK_STYLES.find(x => x.design === des && x.fx === fx);
        return q ? q.k : 'custom';
    }
    function renderQuickStyles() {
        const box = $('quick-styles'); if (!box) return;
        const cur = currentQuickStyle();
        box.innerHTML = QUICK_STYLES.map(q => `<button type="button" class="qs-tile ${cur === q.k ? 'active' : ''}" data-qs="${q.k}" style="--qc:${q.c}"><i class="fa-solid fa-${q.i}"></i><strong>${escapeHTML(q.n)}</strong><small>${escapeHTML(q.d)}</small></button>`).join('') +
            `<div class="qs-tile custom ${cur === 'custom' ? 'active' : ''}" style="--qc:#9AA3B5"><i class="fa-solid fa-sliders"></i><strong>Personalizado</strong><small>${cur === 'custom' ? 'Lo armaste a tu gusto' : 'Cambiá cualquier opción'}</small></div>`;
    }
    $('quick-styles').addEventListener('click', (e) => {
        const b = e.target.closest('[data-qs]'); if (!b) return;
        const q = QUICK_STYLES.find(x => x.k === b.dataset.qs); if (!q) return;
        const ds = $('cfg-obs-design'); ds.value = q.design; ds.dispatchEvent(new Event('change', { bubbles: true }));
        const ps = $('cfg-panel-design'); if (ps.value !== 'same') { ps.value = 'same'; ps.dispatchEvent(new Event('change', { bubbles: true })); }
        const fs = $('cfg-obs-bg-fx'); fs.value = q.fx; fs.dispatchEvent(new Event('change', { bubbles: true }));
        $('cfg-obs-fx-bg').checked = !!q.fx && q.fx !== 'none';
        $('cfg-obs-fx-alpha').value = 100; $('cfg-obs-fx-alpha').dispatchEvent(new Event('input', { bubbles: true }));
        $('cfg-obs-bg-front').value = 0; $('cfg-obs-bg-front').dispatchEvent(new Event('input', { bubbles: true }));
        const ca = $('cfg-obs-card-auto'); if (!ca.checked) { ca.checked = true; ca.dispatchEvent(new Event('change', { bubbles: true })); }
        setSettingsDirty(true); previewLook(); sendObsStyle(); renderQuickStyles();
        if (dzSide !== 'obs') setDzSide('obs');
    });
    ['cfg-obs-design', 'cfg-obs-bg-fx'].forEach(id => $(id).addEventListener('change', () => setTimeout(renderQuickStyles, 0)));

    syncHeaderToggles();
    updateLiveBadge();
    initExtras();
    loadCustomIcons();
    if (document.getElementById('about-version')) document.getElementById('about-version').textContent = APP_VERSION;
    initLinks();
    applyTheme();
    initThemePicker();
    initLook();
    initTextScales();
    initConnectionsForm();
    initReset();

    // --- Render inicial (carga automática desde base de datos persistente) ---
    render();

    // Portada de inicio: se va cuando la app está lista, con un mínimo de 0,8 s para que no parpadee
    (function () {
        const sp = document.getElementById('splash');
        if (!sp) return;
        setTimeout(() => { sp.classList.add('out'); setTimeout(() => sp.remove(), 400); }, Math.max(0, 800 - performance.now()));
    })();
});
