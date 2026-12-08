/**
 * ST API Switcher · API 快切
 * 一键切换 OpenAI 兼容接口的 URL + API Key + 模型
 * https://github.com/idx425/st-api-switcher
 * License: MIT
 */
(() => {
    'use strict';

    const MODULE = 'st_api_switcher';
    const EXT_NAME = 'st-api-switcher';
    const VERSION = '4.3.0';
    const REPO_PATH = 'hikorido/st-api-switcher';
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    // Keep these values aligned with TauriTavern's custom API format selector.
    const CUSTOM_FORMATS = Object.freeze([
        { value: 'openai_compat', source: 'custom', label: 'OpenAI Chat Completions' },
        { value: 'openai_responses', source: 'custom_openai_responses', label: 'OpenAI Responses' },
        { value: 'claude_messages', source: 'custom_claude_messages', label: 'Claude Messages' },
        { value: 'gemini_generate_content', source: 'custom_gemini_generate_content', label: 'Gemini Generate Content' },
        { value: 'gemini_interactions', source: 'custom_gemini_interactions', label: 'Gemini Interactions' },
    ]);
    const DEFAULT_CUSTOM_FORMAT = CUSTOM_FORMATS[0].value;
    const formatInfo = (value) => CUSTOM_FORMATS.find((item) => item.value === value) || CUSTOM_FORMATS[0];
    const PROFILE_SOURCES = Object.freeze(['custom', 'vertexai']);
    const VERTEX_AUTH_MODES = Object.freeze(['full', 'express']);
    const COMMON_VERTEX_MODELS = Object.freeze([
        'gemini-2.5-pro',
        'gemini-2.5-flash',
        'gemini-2.5-flash-lite',
        'gemini-2.0-flash',
    ]);
    const normalizeSource = (value) => (value === 'vertexai' ? 'vertexai' : 'custom');
    const normalizeVertexAuthMode = (value) => (value === 'express' ? 'express' : 'full');
    const normalizeRegion = (value) => String(value || '').trim();

    function getCtx() {
        try {
            return SillyTavern.getContext();
        } catch {
            return null;
        }
    }

    jQuery(async () => {
        const ctx = getCtx();
        if (!ctx) {
            console.error('[API快切] 无法获取 SillyTavern context，扩展未加载（酒馆版本过旧？）');
            return;
        }

        /* ---------------- 设置存取 ---------------- */
        // 只补全结构，绝不因 profiles 异常而整包清空（避免误伤其它字段）
        if (!ctx.extensionSettings[MODULE] || typeof ctx.extensionSettings[MODULE] !== 'object') {
            ctx.extensionSettings[MODULE] = { profiles: [] };
        }
        const settings = ctx.extensionSettings[MODULE];
        const save = () => ctx.saveSettingsDebounced();
        const themeRoots = '.aqs-settings, #aqs_api_embed, #aqs_quick_panel, #aqs_model_modal, .aqs-card-popover';
        settings.theme = settings.theme === 'dark' ? 'dark' : 'light';
        settings.quickModelCols = settings.quickModelCols === 1 ? 1 : 2;

        function applyTheme(roots = $(themeRoots)) {
            roots.attr('data-aqs-theme', settings.theme);
            const dark = settings.theme === 'dark';
            const label = dark ? '切换至浅色主题' : '切换至深色主题';
            roots.find('#aqs_theme_toggle').attr({
                'aria-label': label,
                'aria-pressed': String(dark),
                title: label,
            }).find('i').toggleClass('fa-sun', dark).toggleClass('fa-moon', !dark);
        }

        const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        function uniqStrings(items) {
            const out = [];
            const seen = new Set();
            for (const item of items || []) {
                const v = String(item || '').trim();
                if (!v || seen.has(v)) continue;
                seen.add(v);
                out.push(v);
            }
            return out;
        }
        function splitModelValues(...values) {
            const out = [];
            for (const value of values) {
                if (Array.isArray(value)) out.push(...value);
                else out.push(...String(value || '').split(/[\n,，;；]+/));
            }
            return uniqStrings(out);
        }
        if (!Array.isArray(settings.profiles)) settings.profiles = [];
        if (!settings.groupCollapsed || typeof settings.groupCollapsed !== 'object') settings.groupCollapsed = {};
        if (!settings.modelCollapsed || typeof settings.modelCollapsed !== 'object') settings.modelCollapsed = {};
        if (!Array.isArray(settings.secretIds)) settings.secretIds = [];
        settings.secretIds = uniqStrings(settings.secretIds);
        if (typeof settings.autoSyncNative !== 'boolean') settings.autoSyncNative = true;
        if (!Array.isArray(settings.recentProfiles)) settings.recentProfiles = [];
        settings.recentProfiles = uniqStrings(settings.recentProfiles);
        if (!['all', 'recent', 'favorites'].includes(settings.quickFilter)) settings.quickFilter = 'all';
        // 清洗脏数据：保证每条站点字段类型稳定；仅在实际改动时落盘
        const rawProfiles = Array.isArray(settings.profiles) ? settings.profiles : [];
        const cleanProfiles = rawProfiles
            .filter((p) => p && typeof p === 'object')
            .map((p) => {
                const source = normalizeSource(p.source);
                const authMode = source === 'vertexai' ? normalizeVertexAuthMode(p.authMode) : 'full';
                const region = source === 'vertexai' ? normalizeRegion(p.region) : '';
                const models = splitModelValues(p.model, p.models);
                const model = models[0] || '';
                const rawKey = p.key !== undefined ? p.key : p.apiKey;
                const key = source === 'vertexai' && authMode !== 'express'
                    ? ''
                    : (typeof rawKey === 'string' ? rawKey : String(rawKey || ''));
                return {
                    id: typeof p.id === 'string' && p.id ? p.id : uid(),
                    name: String(p.name || '').trim() || '未命名',
                    source,
                    authMode,
                    region,
                    url: source === 'vertexai' ? '' : String(p.url || '').trim().replace(/\/+$/, ''),
                    key,
                    model,
                    models,
                    group: typeof p.group === 'string' ? p.group.trim() : '',
                    favorite: p.favorite === true,
                    needsKey: source === 'vertexai' && authMode !== 'express' ? false : p.needsKey === true,
                    nativeKeyId: source === 'vertexai' ? '' : (typeof p.nativeKeyId === 'string' ? p.nativeKeyId : ''),
                    apiFormat: source === 'vertexai' ? DEFAULT_CUSTOM_FORMAT : formatInfo(p.apiFormat).value,
                    lastCheck: p.lastCheck && typeof p.lastCheck === 'object' ? {
                        ok: p.lastCheck.ok === true,
                        at: Number(p.lastCheck.at) || 0,
                        count: Math.max(0, Math.floor(Number(p.lastCheck.count) || 0)),
                    } : null,
                };
            });
        const dirty = rawProfiles.length !== cleanProfiles.length || rawProfiles.some((p, i) => {
            const c = cleanProfiles[i];
            if (!p || !c) return true;
            const rawKey = p.key !== undefined ? p.key : p.apiKey;
            return p.id !== c.id || String(p.name || '') !== c.name
                || p.source !== c.source || p.authMode !== c.authMode || String(p.region || '').trim() !== c.region
                || (c.source === 'custom' && String(p.url || '').replace(/\/+$/, '') !== c.url)
                || String(rawKey || '') !== c.key || splitModelValues(p.model, p.models).join('\n') !== c.models.join('\n')
                || String(p.group || '').trim() !== c.group
                || p.apiFormat !== c.apiFormat;
        });
        settings.profiles = cleanProfiles;
        if (dirty) {
            try { save(); } catch { /* ignore */ }
        }

        let editingId = null;
        let searchQuery = '';  // 全局搜索关键词

        /* ---------------- 工具 ---------------- */
        const normUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
        const normalizeApiBaseUrl = (u) => normUrl(u).replace(/\/(?:chat\/completions|responses|messages|models(?:\/[^/]+:generateContent)?)$/i, '');
        function validApiUrl(value) {
            try {
                const url = new URL(value);
                return /^https?:\/\//i.test(value) && ['http:', 'https:'].includes(url.protocol)
                    && !url.username && !url.password && !url.search && !url.hash;
            } catch { return false; }
        }
        const currentSource = () => {
            const host = getCtx();
            const api = $('#main_api').val() ?? host?.mainApi;
            if (api !== 'openai') return '';
            const selection = $('#chat_completion_source').val() ?? host?.chatCompletionSettings?.chat_completion_source;
            if (selection === 'vertexai') return 'vertexai';
            if (CUSTOM_FORMATS.some((item) => item.source === selection) || selection === 'custom') return 'custom';
            return '';
        };
        const currentFormat = () => {
            const host = getCtx()?.chatCompletionSettings;
            const selection = $('#chat_completion_source').val();
            if (selection != null) return CUSTOM_FORMATS.find((item) => item.source === selection)?.value || DEFAULT_CUSTOM_FORMAT;
            return host?.chat_completion_source === 'custom' ? formatInfo(host.custom_api_format).value : DEFAULT_CUSTOM_FORMAT;
        };
        const currentUrl = () => {
            const host = getCtx();
            if (currentSource() !== 'custom') return '';
            return normalizeApiBaseUrl($('#custom_api_url_text').val() ?? host?.chatCompletionSettings?.custom_url);
        };
        const currentVertexAuthMode = () => {
            const host = getCtx()?.chatCompletionSettings;
            const domVal = $('#vertexai_auth_mode').val();
            return normalizeVertexAuthMode(domVal ?? host?.vertexai_auth_mode);
        };
        const currentVertexRegion = () => {
            const host = getCtx()?.chatCompletionSettings;
            const domVal = $('#vertexai_region').val();
            return normalizeRegion(domVal ?? host?.vertexai_region);
        };
        const sameConnection = (a, b) => {
            const sa = normalizeSource(a.source);
            const sb = normalizeSource(b.source);
            if (sa !== sb) return false;
            if (sa === 'vertexai') {
                const aa = normalizeVertexAuthMode(a.authMode);
                const ab = normalizeVertexAuthMode(b.authMode);
                if (aa !== ab) return false;
                if (normalizeRegion(a.region) !== normalizeRegion(b.region)) return false;
                return aa === 'express' ? String(a.key || '') === String(b.key || '') : true;
            }
            return normalizeApiBaseUrl(a.url) === normalizeApiBaseUrl(b.url)
                && String(a.key || '') === String(b.key || '')
                && String(a.nativeKeyId || '') === String(b.nativeKeyId || '')
                && formatInfo(a.apiFormat).value === formatInfo(b.apiFormat).value;
        };
        const currentModel = () => {
            const host = getCtx()?.chatCompletionSettings;
            if (currentSource() === 'vertexai') {
                return String($('#model_vertexai_select').val() ?? host?.vertexai_model ?? '').trim();
            }
            return String($('#custom_model_id').val() ?? host?.custom_model ?? '').trim();
        };
        function currentProfile() {
            const src = currentSource();
            if (!src) return null;
            if (src === 'vertexai') {
                const authMode = currentVertexAuthMode();
                const region = currentVertexRegion();
                const matches = settings.profiles.filter((p) => {
                    if (normalizeSource(p.source) !== 'vertexai') return false;
                    if (normalizeVertexAuthMode(p.authMode) !== authMode) return false;
                    if (p.region && region && normalizeRegion(p.region) !== region) return false;
                    return true;
                });
                if (matches.length === 1) return matches[0];
                const known = matches.find((p) => p.id === activeProfileId);
                if (known) return known;
                const model = currentModel();
                const matchesModel = matches.filter((p) => model && profileModels(p).includes(model));
                return matchesModel.length === 1 ? matchesModel[0] : null;
            }
            const url = currentUrl();
            if (!url) return null;
            const matches = settings.profiles.filter(p => normalizeSource(p.source) === 'custom'
                && normUrl(p.url) === url && formatInfo(p.apiFormat).value === currentFormat());
            if (matches.length === 1) return matches[0];
            const known = matches.find(p => p.id === activeProfileId);
            if (known) return known;
            const model = currentModel();
            const matchesModel = matches.filter(p => model && profileModels(p).includes(model));
            return matchesModel.length === 1 ? matchesModel[0] : null;
        }
        let activeProfileId = null;
        function profileFilterList() {
            const byId = new Map(settings.profiles.map((p) => [p.id, p]));
            if (settings.quickFilter === 'favorites') return orderedProfiles().filter((p) => p.favorite);
            if (settings.quickFilter === 'recent') return settings.recentProfiles.map((id) => byId.get(id)).filter(Boolean);
            return orderedProfiles();
        }

        function previousProfile() {
            const active = currentProfile();
            return settings.recentProfiles.map((id) => settings.profiles.find((p) => p.id === id))
                .find((p) => p && p.id !== active?.id);
        }

        function rememberRecent(p, previous) {
            if (!p?.id) return;
            const ids = [p.id, ...(previous && previous.id !== p.id ? [previous.id] : []), ...settings.recentProfiles];
            settings.recentProfiles = uniqStrings(ids).slice(0, 12);
            save();
        }

        const profileModels = (p) => splitModelValues(p && p.model, p && p.models);
        const ICON_SVG = Object.freeze({
            plug: '<svg class="aqs-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a6 6 0 0 1-12 0V8Z"/></svg>',
            cols2: '<svg class="aqs-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="7" height="7" rx="1.5"/><rect x="14" y="4" width="7" height="7" rx="1.5"/><rect x="3" y="13" width="7" height="7" rx="1.5"/><rect x="14" y="13" width="7" height="7" rx="1.5"/></svg>',
            cols1: '<svg class="aqs-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg>',
        });
        const FORMAT_SHORT = Object.freeze({
            openai_responses: 'Responses', claude_messages: 'Claude',
            gemini_generate_content: 'Gemini', gemini_interactions: 'Gemini·Interactions',
        });
        // 仅非默认来源/格式才显示短标签（OpenAI Chat Completions 不标）
        const profileFormatLabel = (p) => {
            if (normalizeSource(p?.source) === 'vertexai') {
                return normalizeVertexAuthMode(p?.authMode) === 'express' ? 'Vertex·Key' : 'Vertex·JSON';
            }
            return FORMAT_SHORT[p?.apiFormat] || '';
        };
        const profileSourceBadge = (p) => {
            if (normalizeSource(p?.source) === 'vertexai') {
                return normalizeVertexAuthMode(p?.authMode) === 'express' ? '[Vertex · Key]' : '[Vertex · JSON]';
            }
            return '[Custom]';
        };
        const matchSearch = (p) => {
            if (!searchQuery) return true;
            const q = searchQuery.toLowerCase();
            return p.name.toLowerCase().includes(q)
                || p.url.toLowerCase().includes(q)
                || (p.region || '').toLowerCase().includes(q)
                || profileSourceBadge(p).toLowerCase().includes(q)
                || profileModels(p).some((m) => m.toLowerCase().includes(q))
                || (p.group || '').toLowerCase().includes(q);
        };

        function setSelectValueIfNeeded(selector, value) {
            const $el = $(selector);
            if (!$el.length) return false;
            if (String($el.val() || '') === String(value || '')) return false;
            $el.val(value).trigger('change');
            return true;
        }

        async function waitForElement(selector, ms = 2500) {
            const deadline = Date.now() + ms;
            let $el = $(selector);
            while (!$el.length && Date.now() < deadline) {
                await sleep(50);
                $el = $(selector);
            }
            return $el;
        }

        function fetchTimeout(url, opts, ms) {
            const ac = new AbortController();
            const signal = opts.signal;
            const cancel = () => ac.abort(signal.reason);
            if (signal?.aborted) cancel();
            else signal?.addEventListener('abort', cancel, { once: true });
            const t = setTimeout(() => ac.abort(new DOMException('Request timeout', 'TimeoutError')), ms || 8000);
            return fetch(url, { ...opts, signal: ac.signal }).finally(() => {
                clearTimeout(t);
                signal?.removeEventListener('abort', cancel);
            });
        }

        const SECRET_KEY_CUSTOM = 'api_key_custom';
        const SECRET_KEY_VERTEXAI = 'api_key_vertexai';
        const SECRET_LABEL = 'API 快切';
        const TT = Boolean(window.__TAURITAVERN__);

        async function secretRequest(action, payload) {
            const res = await fetchTimeout('/api/secrets/' + action, {
                method: 'POST',
                headers: ctx.getRequestHeaders({ omitContentType: payload === undefined }),
                body: payload === undefined ? undefined : JSON.stringify({ key: SECRET_KEY_CUSTOM, ...payload }),
            });
            if (!res.ok) throw new Error('密钥操作失败 (' + action + ', HTTP ' + res.status + ')');
            return res;
        }

        async function readCustomSecrets() {
            const state = await (await secretRequest('read')).json();
            if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('酒馆返回了无效的密钥状态');
            const entries = state[SECRET_KEY_CUSTOM];
            if (entries == null || entries === false) return [];
            if (entries === true) return [{ active: true }];
            if (!Array.isArray(entries)) throw new Error('酒馆返回了无效的自定义密钥列表');
            return entries.filter(entry => entry && typeof entry === 'object')
                .map(({ id, label, active }) => ({ id, label, active }));
        }

        let suppressNativeRotationSync = 0;
        async function activateNativeSecret(id) {
            if (!TT || !id) throw new Error('缺少 TT 密钥 ID');
            suppressNativeRotationSync++;
            try {
                let secretApi;
                try { secretApi = await import('/scripts/secrets.js'); } catch { /* Older TT builds may not expose the module. */ }
                if (typeof secretApi?.rotateSecret === 'function') {
                    await secretApi.rotateSecret(SECRET_KEY_CUSTOM, id);
                } else {
                    await secretRequest('rotate', { id });
                    if (typeof secretApi?.readSecretState === 'function') await secretApi.readSecretState();
                    $('#main_api').trigger('change');
                    await ctx.eventSource?.emit?.(ctx.eventTypes?.SECRET_ROTATED || 'secret_rotated', SECRET_KEY_CUSTOM);
                }
                const entries = await readCustomSecrets();
                if (!entries.some(entry => entry.id === id && entry.active)) {
                    throw new Error('TT 未能激活所选密钥，请重新选择后再试');
                }
            } finally {
                suppressNativeRotationSync--;
            }
        }

        function isPluginSecret(item) {
            // A label is user editable; only IDs recorded by this extension belong to its temporary slots.
            return Boolean(item?.id && settings.secretIds.includes(String(item.id)));
        }

        async function writeKey(value) {
            const before = await readCustomSecrets();
            // TT 支持保存空值，防止无 Key 站点继承原生槽里的密钥。
            if (!TT && !value && !before.length) return;
            if (!TT && !value) throw new Error('当前宿主无法安全使用无 Key 站点，请在原生连接面板管理已启用的自定义密钥');
            const result = await (await secretRequest('write', { value, label: SECRET_LABEL })).json();
            const id = typeof result?.id === 'string' ? result.id : typeof result === 'string' ? result : '';
            if (!id) throw new Error('密钥写入结果缺少 ID，请在原生连接面板检查当前密钥');
            settings.secretIds = uniqStrings([...settings.secretIds, id]);
            save();
            const after = await readCustomSecrets();
            if ((TT || after.some((item) => item.id)) && !after.some((item) => String(item.id) === id && item.active)) {
                throw new Error('酒馆未启用刚保存的密钥，请重试');
            }
            for (const item of before.filter((entry) => isPluginSecret(entry) && String(entry.id) !== id)) {
                try {
                    await secretRequest('delete', { id: String(item.id) });
                    settings.secretIds = settings.secretIds.filter((known) => known !== String(item.id));
                } catch {
                    toastr.warning('旧的快切密钥暂未清理，下次切换将重试', 'API 快切');
                }
            }
            save();
        }

        async function writeVertexApiKey(value) {
            const keyVal = String(value || '').trim();
            if (!keyVal) throw new Error('Vertex AI Express Mode 缺少 API Key');
            let secretApi;
            try { secretApi = await import('/scripts/secrets.js'); } catch { /* Older builds may not expose /scripts/secrets.js */ }
            const targetKey = secretApi?.SECRET_KEYS?.VERTEXAI || SECRET_KEY_VERTEXAI;
            if (typeof secretApi?.writeSecret === 'function') {
                await secretApi.writeSecret(targetKey, keyVal);
                return;
            }
            const res = await fetchTimeout('/api/secrets/write', {
                method: 'POST',
                headers: ctx.getRequestHeaders(),
                body: JSON.stringify({ key: targetKey, value: keyVal, label: SECRET_LABEL }),
            });
            if (!res.ok) throw new Error('Vertex AI 密钥写入失败 (HTTP ' + res.status + ')');
            if (typeof secretApi?.readSecretState === 'function') {
                await secretApi.readSecretState();
            }
        }

        function setControlValueWithOption(selector, value) {
            const $el = $(selector);
            if (!$el.length) return false;
            const strVal = String(value || '');
            if ($el.is('select')) {
                const exists = $el.find('option').toArray().some((opt) => String(opt.value) === strVal);
                if (!exists && strVal) {
                    $el.append($('<option></option>').val(strVal).text(strVal));
                }
                if (String($el.val() || '') !== strVal) {
                    $el.val(strVal).trigger('change');
                    return true;
                }
                return false;
            }
            if (String($el.val() || '') !== strVal) {
                $el.val(strVal).trigger('input').trigger('change');
                return true;
            }
            return false;
        }

        /* ---------------- 核心：应用配置 ---------------- */
        let applyBusy = false;

        let applyBusyToastAt = 0;
        async function applyProfile(p, modelOverride) {
            if (applyBusy || bindingBusy) {
                if (Date.now() - applyBusyToastAt > 1200) {
                    applyBusyToastAt = Date.now();
                    toastr.info('正在切换，请稍候…', 'API 快切');
                }
                return false;
            }
            applyBusy = true;
            invalidateNativeSync();
            try {
                const previous = currentProfile();
                const sourceType = normalizeSource(p.source);
                const targetModel = String(modelOverride !== undefined ? modelOverride : (p.model || '')).trim();
                let connect;

                if (sourceType === 'vertexai') {
                    const authMode = normalizeVertexAuthMode(p.authMode);
                    const key = String(p.key || '').trim();
                    const region = normalizeRegion(p.region);
                    if (authMode === 'express' && !key) {
                        throw new Error('此 Vertex AI Express 预设缺少 API Key，请在扩展设置中编辑并补填');
                    }

                    const configureVertex = async () => {
                        const main = await waitForElement('#main_api');
                        if (!main.length) throw new Error('请先打开 API 连接抽屉');
                        setSelectValueIfNeeded('#main_api', 'openai');
                        const source = await waitForElement('#chat_completion_source');
                        if (!source.find('option').toArray().some((option) => option.value === 'vertexai')) {
                            throw new Error('当前酒馆版本不支持 Google Vertex AI 渠道');
                        }
                        setSelectValueIfNeeded('#chat_completion_source', 'vertexai');
                        if (ctx.chatCompletionSettings) {
                            ctx.chatCompletionSettings.chat_completion_source = 'vertexai';
                        }

                        await waitForElement('#vertexai_auth_mode, #model_vertexai_select');

                        const $authSelect = $('#vertexai_auth_mode');
                        let appliedAuthMode = authMode;
                        if ($authSelect.length) {
                            const options = $authSelect.find('option').toArray().map((opt) => String(opt.value));
                            if (!options.includes(appliedAuthMode) && appliedAuthMode === 'full' && options.includes('service_account')) {
                                appliedAuthMode = 'service_account';
                            }
                            setSelectValueIfNeeded('#vertexai_auth_mode', appliedAuthMode);
                        } else {
                            let $authRadio = $(`input[name="vertexai_auth_mode"][value="${appliedAuthMode}"]`);
                            if (!$authRadio.length && appliedAuthMode === 'full') {
                                $authRadio = $('input[name="vertexai_auth_mode"][value="service_account"]');
                                if ($authRadio.length) appliedAuthMode = 'service_account';
                            }
                            if ($authRadio.length && !$authRadio.prop('checked')) {
                                $authRadio.prop('checked', true).trigger('change');
                            }
                        }
                        if (ctx.chatCompletionSettings) {
                            ctx.chatCompletionSettings.vertexai_auth_mode = appliedAuthMode;
                        }

                        // 严禁写入或清空 vertexai_service_account_json；仅 Express Mode 写入 api_key_vertexai
                        if (authMode === 'express') {
                            await writeVertexApiKey(key);
                            if ($('#api_key_vertexai').length) {
                                $('#api_key_vertexai').val('').trigger('input');
                            }
                        }

                        if (region) {
                            setControlValueWithOption('#vertexai_region', region);
                            if (ctx.chatCompletionSettings) {
                                ctx.chatCompletionSettings.vertexai_region = region;
                            }
                        }

                        if (targetModel) {
                            setControlValueWithOption('#model_vertexai_select', targetModel);
                            if (ctx.chatCompletionSettings) {
                                ctx.chatCompletionSettings.vertexai_model = targetModel;
                            }
                        }

                        save();
                        return document.getElementById('api_button_openai');
                    };

                    if (TT) {
                        const { withConnectionValidationSuspended } = await import('/script.js');
                        if (typeof withConnectionValidationSuspended !== 'function') throw new Error('此 TT 版本缺少安全切换连接所需的接口');
                        connect = await withConnectionValidationSuspended('API 快切', configureVertex);
                    } else {
                        connect = await configureVertex();
                    }
                    activeProfileId = p.id;
                    if (connect?.isConnected) connect.click();
                    save();
                    rememberRecent(p, previous);
                    toastr.info('已切换到「' + p.name + '」（' + profileSourceBadge(p) + '）', 'API 快切');
                    renderAll();
                    setTimeout(() => { try { renderAll(); } catch { /* ignore */ } }, 400);
                    return true;
                }

                const url = normUrl(p.url);
                const key = String(p.key || '');
                if (p.needsKey && !key && !p.nativeKeyId) throw new Error('此站点缺少 API Key，请在扩展设置中编辑并补填');
                if (!validApiUrl(url)) throw new Error('请填写有效的 HTTP(S) API 基础地址');

                const targetFormat = formatInfo(p.apiFormat);
                const controls = '#main_api, #chat_completion_source, #custom_api_url_text, #custom_model_id, #api_key_custom, #api_button_openai';
                const getControls = () => Object.fromEntries([...document.querySelectorAll(controls)].map((el) => [el.id, el]));
                const ready = (fields) => fields.main_api?.value === 'openai' && fields.chat_completion_source?.value === targetFormat.source
                    && fields.custom_api_url_text && fields.custom_model_id && fields.api_key_custom && fields.api_button_openai;
                const configure = async () => {
                    const main = await waitForElement('#main_api');
                    if (!main.length) throw new Error('请先打开 API 连接抽屉');
                    setSelectValueIfNeeded('#main_api', 'openai');
                    const source = await waitForElement('#chat_completion_source');
                    if (!source.find('option').toArray().some((option) => option.value === targetFormat.source)) {
                        throw new Error('此酒馆版本不支持 ' + targetFormat.label + '，请更新酒馆或选择支持的格式');
                    }
                    // TT exposes formats as source options; the backend settings still use source=custom.
                    setSelectValueIfNeeded('#chat_completion_source', targetFormat.source);
                    await waitForElement('#custom_api_url_text');
                    if (!ready(getControls())) throw new Error('自定义连接面板尚未就绪，请打开 API 连接抽屉重试');
                    if (!key && p.nativeKeyId) {
                        const entries = await readCustomSecrets();
                        const bound = entries.find(item => item.id === p.nativeKeyId);
                        if (!bound) throw new Error('已绑定的 TT 密钥不存在，请重新绑定或编辑站点填写 Key');
                        if (!bound.active) await activateNativeSecret(bound.id);
                    } else await writeKey(key);
                    const fields = getControls();
                    if (!ready(fields)) throw new Error('切换期间连接面板发生变化，请重试');
                    $(fields.custom_api_url_text).val(url).trigger('input').trigger('change');
                    $(fields.custom_model_id).val(targetModel).trigger('input').trigger('change');
                    $(fields.api_key_custom).val('').trigger('input');
                    return fields.api_button_openai;
                };
                if (TT) {
                    const { withConnectionValidationSuspended } = await import('/script.js');
                    if (typeof withConnectionValidationSuspended !== 'function') throw new Error('此 TT 版本缺少安全切换连接所需的接口');
                    connect = await withConnectionValidationSuspended('API 快切', configure);
                } else {
                    connect = await configure();
                }
                if (!connect.isConnected) throw new Error('连接面板已关闭，请打开后重试');
                activeProfileId = p.id;
                connect.click();
                save();
                rememberRecent(p, previous);
                toastr.info('已提交「' + p.name + '」，请查看酒馆连接状态', 'API 快切');
                renderAll();
                // Connect 异步改 DOM 后补刷一次高亮
                setTimeout(() => { try { renderAll(); } catch { /* ignore */ } }, 400);
                return true;
            } catch (err) {
                console.error('[API快切]', err);
                toastr.error(String(err && err.message || err), 'API 快切失败');
                return false;
            } finally {
                applyBusy = false;
            }
        }

        /* ---------------- 更新检查（一键更新） ---------------- */
        let updGlobal = false;
        let updState = 'idle';

        function setUpdateState(s) {
            updState = s;
            const btn = $('#aqs_update_btn');
            if (!btn.length) return;
            const map = {
                idle: '<i class="fa-solid fa-satellite-dish"></i> 检查更新',
                checking: '<i class="fa-solid fa-circle-notch fa-spin"></i> 检测中',
                latest: '<i class="fa-solid fa-circle-check"></i> 已最新',
                available: '<i class="fa-solid fa-cloud-arrow-down"></i> 新版本·点击更新',
                updating: '<i class="fa-solid fa-circle-notch fa-spin"></i> 更新中',
                updated: '<i class="fa-solid fa-rotate-right"></i> 刷新生效',
            };
            btn.html(map[s] || map.idle);
            btn.toggleClass('aqs-update-avail', s === 'available' || s === 'updated');
        }

        let scopeCache;


        async function resolveInstallScope() {
            if (scopeCache !== undefined) return scopeCache;
            try {
                const res = await fetchTimeout('/api/extensions/discover', {
                    method: 'GET',
                    headers: ctx.getRequestHeaders(),
                });
                if (res.ok) {
                    const list = await res.json();
                    const hit = Array.isArray(list) && list.find((e) =>
                        e && (e.name === `third-party/${EXT_NAME}` || e.name === EXT_NAME));
                    if (hit) {
                        scopeCache = String(hit.type).toLowerCase() === 'global';
                        return scopeCache;
                    }
                }
            } catch { /* 后端不支持 discover 时走盲测 */ }
            scopeCache = null;
            return null;
        }

        function cmpVer(a, b) {
            const parse = (v) => String(v || '')
                .replace(/^v/i, '')
                .split(/[.+_-]/)
                .map((x) => {
                    const n = parseInt(x, 10);
                    return Number.isFinite(n) ? n : 0;
                });
            const pa = parse(a), pb = parse(b);
            const len = Math.max(pa.length, pb.length, 3);
            for (let i = 0; i < len; i++) {
                const d = (pa[i] || 0) - (pb[i] || 0);
                if (d) return d;
            }
            return 0;
        }

        async function checkRemoteManifest() {
            const urls = [
                `https://raw.githubusercontent.com/${REPO_PATH}/main/manifest.json`,
                `https://cdn.jsdelivr.net/gh/${REPO_PATH}@main/manifest.json`,
                `https://fastly.jsdelivr.net/gh/${REPO_PATH}@main/manifest.json`,
            ];
            for (const u of urls) {
                try {
                    const res = await fetchTimeout(u, { cache: 'no-cache' }, 6000);
                    if (!res.ok) continue;
                    const m = await res.json();
                    if (m && m.version) return m.version;
                } catch { /* 换下一个源 */ }
            }
            return null;
        }

        let updateNotified = false;

        function notifyUpdate(remoteVer, force) {
            if (updateNotified && !force) return;
            updateNotified = true;
            const label = remoteVer ? ' v' + remoteVer : '';
            toastr.info(
                '检测到新版本' + label + '，点击此通知立即更新（或在插件面板顶部点更新按钮）',
                'API 快切 · 有更新',
                { timeOut: 12000, extendedTimeOut: 4000, onclick: () => doUpdate() },
            );
        }

        async function checkUpdate(silent) {
            if (updState === 'checking' || updState === 'updating') return;
            setUpdateState('checking');
            const scope = await resolveInstallScope();
            const tries = scope === null ? [true, false] : [scope];
            let backendErr = null;
            for (const g of tries) {
                try {
                    const res = await fetchTimeout('/api/extensions/version', {
                        method: 'POST',
                        headers: ctx.getRequestHeaders(),
                        body: JSON.stringify({ extensionName: EXT_NAME, global: g }),
                    });
                    if (!res.ok) {
                        backendErr = await res.text().catch(() => 'HTTP ' + res.status);
                        continue;
                    }
                    const data = await res.json();
                    updGlobal = g;
                    if (data.isUpToDate === false) {
                        setUpdateState('available');
                        notifyUpdate('', !silent);
                    } else {
                        setUpdateState('latest');
                        if (!silent) toastr.success('已是最新版本 v' + VERSION, 'API 快切');
                    }
                    return;
                } catch (e) { backendErr = String(e && e.message || e); }
            }
            const remoteVer = await checkRemoteManifest();
            if (remoteVer && cmpVer(remoteVer, VERSION) > 0) {
                if (scope !== null) updGlobal = scope;
                setUpdateState('available');
                notifyUpdate(remoteVer, !silent);
                return;
            }
            if (remoteVer) {
                setUpdateState('latest');
                if (!silent) toastr.success('已是最新版本 v' + VERSION, 'API 快切');
                return;
            }
            setUpdateState('idle');
            if (!silent) {
                const hint = /not found/i.test(backendErr || '')
                    ? '后端找不到扩展目录（可能安装方式不受支持）'
                    : '后端无法连接 GitHub（如在国内请开启代理后重试）';
                toastr.warning('无法检查更新：' + hint, 'API 快切');
            }
        }

        async function doUpdate() {
            if (updState === 'updating') return;
            setUpdateState('updating');
            const scope = await resolveInstallScope();
            const tries = scope === null ? [updGlobal, !updGlobal] : [scope];
            let lastErr = null;
            for (const g of tries) {
                try {
                    const res = await fetchTimeout('/api/extensions/update', {
                        method: 'POST',
                        headers: ctx.getRequestHeaders(),
                        body: JSON.stringify({ extensionName: EXT_NAME, global: g }),
                    }, 30000);
                    if (!res.ok) {
                        lastErr = await res.text().catch(() => 'HTTP ' + res.status);
                        continue;
                    }
                    setUpdateState('updated');
                    if (confirm('更新完成！立即刷新页面使新版本生效？')) {
                        location.reload();
                    }
                    return;
                } catch (e) { lastErr = String(e && e.message || e); }
            }
            setUpdateState('available');
            let hint = lastErr || '未知错误';
            if (/metadata is missing/i.test(hint)) {
                hint = '扩展缺少安装来源信息，请在「管理扩展」里删除后，用「安装扩展」粘贴仓库链接重装一次（已保存的配置不会丢失）';
            } else if (/not found/i.test(hint)) {
                hint = '后端找不到扩展目录，请删除后用「安装扩展」重装一次（配置不会丢失）';
            } else if (/network|fetch|timeout|abort|connect/i.test(hint)) {
                hint = '无法连接 GitHub 下载更新（如在国内请开启代理后重试）';
            }
            toastr.error(hint, '更新失败');
        }

        /* ---------------- 模型列表获取 ---------------- */
        function candidateUrls(url) {
            const base = normUrl(url);
            if (!base) return [];
            const out = [base];
            // 有人只填域名、有人多写一层 /v1 —— 都试一遍
            if (/\/v1$/i.test(base)) {
                const root = base.replace(/\/v1$/i, '');
                if (root && !out.includes(root)) out.push(root);
            } else if (!/\/v\d+$/i.test(base)) {
                const withV1 = base + '/v1';
                if (!out.includes(withV1)) out.push(withV1);
            }
            return out;
        }

        function extractModels(json) {
            if (!json) return [];
            let arr = [];
            if (Array.isArray(json)) arr = json;
            else if (Array.isArray(json.data)) arr = json.data;
            else if (json.data && Array.isArray(json.data.data)) arr = json.data.data;
            else if (Array.isArray(json.models)) arr = json.models;
            else if (json.data && Array.isArray(json.data.models)) arr = json.data.models;
            return arr
                .map((m) => (typeof m === 'string' ? m : (m && (m.id || m.model || m.name))))
                .filter(Boolean)
                .map(String);
        }

        function errMsgFromJson(json, fallback) {
            if (!json) return fallback || '未知错误';
            if (typeof json.error === 'string' && json.error && json.error !== 'true') return json.error;
            if (json.error && typeof json.error === 'object') {
                const m = json.error.message || json.error.msg || json.error.code;
                if (m) return String(m);
            }
            if (json.message) return String(json.message);
            if (json.error_message) return String(json.error_message);
            if (json.error === true) return fallback || '上游接口报错（常见：Key 无效、URL 不对、或酒馆服务器 IP 被拦）';
            return fallback || '未知错误';
        }

        function humanizeFetchErr(msg) {
            const s = String(msg || '');
            if (/未填写 API Key/.test(s)) return s;
            if (/401|Unauthorized|invalid.?api.?key|incorrect.?api.?key|authentication/i.test(s)) {
                return '密钥无效或无权限（401）。请确认该站点自己的 API Key 已填对';
            }
            if (/403|Forbidden/i.test(s)) {
                return '被拒绝访问（403）。可能是 Key 权限不足，或站点拦了当前网络';
            }
            if (/Failed to fetch|NetworkError|CORS|blocked by CORS|Load failed/i.test(s)) {
                return '浏览器无法直连。请检查网络和站点的 CORS 配置，或手动填写模型 ID';
            }
            if (/timeout|aborted|AbortError/i.test(s)) {
                return '请求超时。站点太慢或当前网络访问不到该域名';
            }
            if (/接口报错|上游 \/models 失败|error\s*:\s*true/i.test(s)) {
                return '上游 /models 失败。常见原因：Key 不对、URL 多/少了 /v1、或酒馆服务器 IP 被中转站拦截';
            }
            return s;
        }

        async function fetchModelList(url, key, signal, { nativeKeyId, exact = false, apiFormat = DEFAULT_CUSTOM_FORMAT } = {}) {
            if (!validApiUrl(url)) throw new Error('请填写有效的 HTTP(S) API 基础地址');
            const useKey = String(key || '').trim();
            const format = formatInfo(apiFormat).value;
            if (!TT && format !== DEFAULT_CUSTOM_FORMAT) throw new Error('此格式的模型列表需要新版 TT 支持，也可手动填写模型 ID');
            let lastError;
            const bases = exact || format.startsWith('gemini_') ? [url] : candidateUrls(url);
            for (const base of bases) {
                if (signal?.aborted) throw signal.reason;
                try {
                    const target = TT ? '/api/backends/chat-completions/status' : base + '/models';
                    const authorization = useKey ? 'Bearer ' + useKey : '';
                    const options = TT ? {
                        method: 'POST',
                        headers: ctx.getRequestHeaders(),
                        body: JSON.stringify({
                            chat_completion_source: 'custom', custom_api_format: format,
                            // TT's explicit proxy credentials avoid reading the active site's secret.
                            // Native adapters then apply the selected protocol's authentication and trust checks.
                            ...(!useKey && nativeKeyId ? { custom_url: base, secret_id: nativeKeyId }
                                : { custom_url: '', reverse_proxy: base, proxy_password: useKey }),
                        }),
                    } : {
                        method: 'GET', headers: { Accept: 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
                        cache: 'no-store', redirect: 'error', credentials: 'omit',
                    };
                    const res = await fetchTimeout(target, { ...options, signal }, 12000);
                    const json = await res.json().catch(() => null);
                    if (!res.ok || json?.error || json?.cancelled) {
                        const error = new Error(String(errMsgFromJson(json, 'HTTP ' + res.status)).replaceAll(useKey || '\0', '[已隐藏]'));
                        if (TT || res.status === 401 || res.status === 403) throw Object.assign(error, { terminal: true });
                        throw error;
                    }
                    const models = uniqStrings(extractModels(json)).sort((a, b) => a.localeCompare(b));
                    if (models.length) return models;
                    lastError = new Error('接口没有返回模型列表');
                } catch (error) {
                    if (signal?.aborted) throw signal.reason;
                    if (error.terminal) throw error;
                    lastError = error;
                }
            }
            throw new Error(humanizeFetchErr(lastError?.message || '获取模型失败'));
        }

        function viewportSize() {
            const viewport = window.visualViewport;
            return viewport?.width > 0 && viewport?.height > 0
                ? { vw: Math.min(viewport.width, window.innerWidth), vh: Math.min(viewport.height, window.innerHeight), x: viewport.offsetLeft, y: viewport.offsetTop }
                : { vw: window.innerWidth, vh: window.innerHeight, x: 0, y: 0 };
        }

        function layoutModelModal(overlay) {
            const { vw, vh, x, y } = viewportSize();
            overlay.style.setProperty('--aqs-vw', vw + 'px');
            overlay.style.setProperty('--aqs-vh', vh + 'px');
            overlay.style.setProperty('--aqs-vx', x + 'px');
            overlay.style.setProperty('--aqs-vy', y + 'px');
            overlay.classList.toggle('aqs-short', vh < 320);
        }

        let closeModelPicker;

        function openModelPicker({ source, url, key, nativeKeyId, apiFormat, currentModels, defaultModel, isCurrent, onConfirm }) {
            url = normUrl(url);
            if (source !== 'vertexai' && !validApiUrl(url)) { toastr.warning('请填写有效的 HTTP(S) API 基础地址'); return; }

            closeModelPicker?.();
            const request = new AbortController();
            const opener = document.activeElement;
            const overlay = $(`
                <div id="aqs_model_modal" role="dialog" aria-modal="true" aria-label="选择模型">
                  <div class="aqs-modal-box">
                    <div class="aqs-modal-head">
                      <span>选择模型</span>
                      <button type="button" class="aqs-modal-close" aria-label="关闭"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
                    </div>
                    <input class="text_pole aqs-modal-filter" type="search" aria-label="搜索模型" placeholder="搜索模型…">
                    <div class="aqs-modal-actions" role="group" aria-label="模型筛选">
                      <div class="aqs-modal-tabs">
                        <button type="button" class="aqs-btn aqs-modal-all">全部</button>
                        <button type="button" class="aqs-btn aqs-modal-selected">已选</button>
                      </div>
                      <div class="aqs-modal-bulk">
                        <button type="button" class="aqs-btn aqs-modal-select-all">全选</button>
                        <button type="button" class="aqs-btn aqs-modal-clear">清空</button>
                      </div>
                    </div>
                    <div class="aqs-modal-list">
                      <div class="aqs-modal-loading"><i class="fa-solid fa-circle-notch fa-spin"></i>&nbsp; 正在获取模型…</div>
                    </div>
                    <div class="aqs-modal-foot">
                      <span class="aqs-modal-count"></span>
                      <button type="button" class="aqs-btn aqs-modal-cancel">取消</button>
                      <button type="button" class="aqs-btn aqs-btn-primary aqs-modal-confirm" disabled>确认更新</button>
                    </div>
                  </div>
                </div>`);
            // 挂到 <html>，避开 body 内 transform/overflow 把 fixed 算歪
            applyTheme(overlay);
            $(document.documentElement).append(overlay);
            if (!window.matchMedia('(pointer: coarse)').matches) overlay.find('.aqs-modal-filter')[0].focus({ preventScroll: true });
            const host = overlay[0];
            const relayout = () => { if (host.isConnected) layoutModelModal(host); };
            const onResize = relayout;
            relayout();
            window.addEventListener('resize', onResize);
            window.addEventListener('orientationchange', onResize);
            if (window.visualViewport) {
                window.visualViewport.addEventListener('resize', onResize);
                window.visualViewport.addEventListener('scroll', onResize);
            }

            const prevOverflow = document.body.style.overflow;
            const prevHtmlOverflow = document.documentElement.style.overflow;
            let isClosed = false;
            const close = () => {
                if (isClosed) return;
                isClosed = true;
                document.body.style.overflow = prevOverflow;
                document.documentElement.style.overflow = prevHtmlOverflow;
                window.removeEventListener('resize', onResize);
                window.removeEventListener('orientationchange', onResize);
                if (window.visualViewport) {
                    window.visualViewport.removeEventListener('resize', onResize);
                    window.visualViewport.removeEventListener('scroll', onResize);
                }
                overlay.remove();
                request.abort();
                closeModelPicker = undefined;
                document.removeEventListener('keydown', onKey, true);
                if (opener?.isConnected) opener.focus({ preventScroll: true });
            };
            document.body.style.overflow = 'hidden';
            document.documentElement.style.overflow = 'hidden';
            // 弹窗挂在 html 上，点击事件若冒泡到 document，酒馆会判定"点击了面板外部"
            // 而关闭整个扩展设置面板，导致选完模型被踢回主界面 —— 全部拦截
            overlay.on('pointerdown pointerup mousedown mouseup click touchstart touchend wheel', (e) => {
                e.stopPropagation();
                if (e.type === 'click' && e.target === host) close();
            });
            overlay.on('keydown keyup', (event) => event.stopPropagation());
            overlay.find('.aqs-modal-close').on('click', close);
            const onKey = (e) => {
                if (e.key !== 'Escape') return;
                e.preventDefault();
                e.stopImmediatePropagation();
                close();
            };
            document.addEventListener('keydown', onKey, true);
            closeModelPicker = close;

            const list = overlay.find('.aqs-modal-list');
            const showError = (msg) => {
                list.empty();
                const box = $('<div class="aqs-empty aqs-modal-error"></div>');
                box.append($('<div></div>').text(String(msg || '获取失败')));
                $('<button type="button" class="aqs-btn aqs-btn-primary" style="margin-top:12px;">重试</button>')
                    .on('click', () => {
                        list.html('<div class="aqs-modal-loading"><i class="fa-solid fa-circle-notch fa-spin"></i>&nbsp; 正在获取模型…</div>');
                        relayout();
                        doFetch();
                    })
                    .appendTo(box);
                list.append(box);
                relayout();
            };

            const selected = new Set(currentModels);
            let preferred = selected.has(defaultModel) ? defaultModel : selected.values().next().value;
            let selectedOnly = false;
            const rows = new Map();
            const filter = overlay.find('.aqs-modal-filter');
            const all = overlay.find('.aqs-modal-all');
            const selectedTab = overlay.find('.aqs-modal-selected');
            const selectAll = overlay.find('.aqs-modal-select-all');
            const clear = overlay.find('.aqs-modal-clear');
            const confirm = overlay.find('.aqs-modal-confirm');
            const count = overlay.find('.aqs-modal-count');
            const empty = $('<div class="aqs-empty">没有匹配的模型</div>');
            const visibleModels = () => {
                const query = filter.val().trim().toLowerCase();
                return [...rows.keys()].filter(model => (!selectedOnly || selected.has(model)) && model.toLowerCase().includes(query));
            };

            function renderSelection() {
                if (!selected.has(preferred)) preferred = selected.values().next().value;
                const visible = new Set(visibleModels());
                for (const [model, { row, input, makeDefault }] of rows) {
                    const isDefault = model === preferred;
                    row.prop('hidden', !visible.has(model)).toggleClass('aqs-picked', selected.has(model));
                    input.prop('checked', selected.has(model));
                    makeDefault.prop('hidden', !selected.has(model))
                        .text(isDefault ? '默认' : '设默认').attr('aria-pressed', String(isDefault));
                }
                empty.prop('hidden', visible.size > 0);
                all.attr('aria-pressed', String(!selectedOnly)).text('全部 (' + rows.size + ')');
                selectedTab.attr('aria-pressed', String(selectedOnly)).text('已选 (' + selected.size + ')');
                selectAll.prop('disabled', ![...visible].some(model => !selected.has(model)));
                clear.prop('disabled', ![...visible].some(model => selected.has(model)));
                confirm.prop('disabled', !rows.size || !selected.size).text('确认更新 (' + selected.size + ')');
                count.text('已选 ' + selected.size + ' 个');
            }

            function showModels(models) {
                if (isClosed) return;
                const upstream = new Set(models);
                const manual = currentModels.filter(model => !upstream.has(model));
                const fragment = document.createDocumentFragment();
                for (const model of uniqStrings([...manual, ...models])) {
                    const row = $('<div class="aqs-modal-item"></div>');
                    const label = $('<label class="aqs-modal-choice"></label>').appendTo(row);
                    const input = $('<input type="checkbox">').attr('aria-label', model).appendTo(label);
                    $('<span></span>').text(model).appendTo(label);
                    if (!upstream.has(model)) $('<span class="aqs-chip">手动保留</span>').appendTo(label);
                    const makeDefault = $('<button type="button" class="aqs-btn"></button>')
                        .attr('aria-label', '设为默认：' + model).appendTo(row);
                    input.on('change', () => {
                        if (input.prop('checked')) selected.add(model);
                        else selected.delete(model);
                        renderSelection();
                    });
                    makeDefault.on('click', () => {
                        selected.add(model);
                        preferred = model;
                        renderSelection();
                    });
                    rows.set(model, { row, input, makeDefault });
                    fragment.append(row[0]);
                }
                list.empty().append(fragment, empty);
                renderSelection();
                relayout();
            }

            filter.on('input', renderSelection).on('keydown', (event) => {
                if (event.key === 'Enter' && !event.originalEvent?.isComposing && event.which !== 229) event.preventDefault();
                event.stopPropagation();
            });
            all.on('click', () => { selectedOnly = false; renderSelection(); });
            selectedTab.on('click', () => { selectedOnly = true; renderSelection(); });
            selectAll.on('click', () => { visibleModels().forEach(model => selected.add(model)); renderSelection(); });
            clear.on('click', () => { visibleModels().forEach(model => selected.delete(model)); renderSelection(); });
            overlay.find('.aqs-modal-cancel').on('click', close);
            confirm.on('click', () => {
                if (!selected.size || !rows.size) return;
                if (!isCurrent()) {
                    close();
                    toastr.warning('配置已变化，请重新打开模型选择。', 'API 快切');
                    return;
                }
                const models = uniqStrings([preferred, ...selected]);
                close();
                onConfirm(models, preferred);
            });

            const doFetch = () => {
                fetchModelList(url, key, request.signal, { nativeKeyId, apiFormat })
                    .then(showModels)
                    .catch((err) => {
                        if (isClosed) return;
                        const msg = humanizeFetchErr(String(err && err.message || err));
                        toastr.error(msg, '获取模型失败');
                        showError(msg);
                    });
            };
            renderSelection();
            if (source === 'vertexai') showModels(COMMON_VERTEX_MODELS);
            else doFetch();
        }

        function orderedProfiles() {
            const out = [];
            settings.profiles.filter((p) => !p.group).forEach((p) => out.push(p));
            for (const g of groupNames()) {
                settings.profiles.filter((p) => p.group === g).forEach((p) => out.push(p));
            }
            return out.sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)));
        }

        function isModelFolded(p) {
            if (!p || !p.id) return true;
            return settings.modelCollapsed[p.id] !== false;
        }

        function toggleModelFold(p) {
            if (!p || !p.id) return;
            settings.modelCollapsed[p.id] = !isModelFolded(p);
            save();
        }

        function setProfileModels(p, models, preferred) {
            const list = uniqStrings([preferred, ...splitModelValues(models)]);
            p.models = list;
            p.model = list[0] || '';
        }

        function openProfileModelPicker(profile) {
            const connection = { ...profile };
            const currentModels = profileModels(profile);
            openModelPicker({
                ...connection,
                currentModels,
                defaultModel: currentModels[0],
                isCurrent: () => settings.profiles.includes(profile)
                    && sameConnection(profile, connection)
                    && JSON.stringify(profileModels(profile)) === JSON.stringify(currentModels),
                onConfirm: (models, preferred) => {
                    setProfileModels(profile, models, preferred);
                    save();
                    renderAll();
                },
            });
        }

        function modelSummary(models) {
            if (!models.length) return '';
            if (models.length === 1) return models[0];
            return models[0] + ' +' + (models.length - 1);
        }

        const profileChecks = new Map();
        function invalidateProfileCheck(p) {
            profileChecks.get(p.id)?.abort();
            profileChecks.delete(p.id);
            p.lastCheck = null;
        }

        async function checkProfile(p) {
            if (!p || profileChecks.has(p.id)) return;
            const controller = new AbortController();
            const snapshot = { ...p };
            const current = () => !controller.signal.aborted && settings.profiles.includes(p) && sameConnection(p, snapshot);
            profileChecks.set(p.id, controller);
            updateCardCheck(p);
            try {
                if (p.needsKey && !p.key && !p.nativeKeyId) throw new Error('此站点缺少密钥，请绑定或补填后重试');
                const models = await fetchModelList(snapshot.url, snapshot.key, controller.signal, {
                    nativeKeyId: snapshot.nativeKeyId, apiFormat: snapshot.apiFormat, exact: true,
                });
                if (!current()) return;
                p.lastCheck = { ok: true, at: Date.now(), count: models.length };
                save();
                toastr.success('「' + p.name + '」模型列表可读取，共 ' + models.length + ' 个；聊天是否可用请在酒馆验证。', '模型列表检查');
            } catch (error) {
                if (!current()) return;
                // Persist only bounded status facts; upstream error text can contain credentials.
                p.lastCheck = { ok: false, at: Date.now(), count: 0 };
                save();
                toastr.error(humanizeFetchErr(error?.message || error), '模型列表检查失败');
            } finally {
                if (profileChecks.get(p.id) === controller) profileChecks.delete(p.id);
                if (settings.profiles.includes(p)) updateCardCheck(p);
            }
        }

        function checkLabel(p) {
            if (profileChecks.has(p.id)) return '检查中…';
            if (!p.lastCheck) return '';
            return p.lastCheck.ok ? p.lastCheck.count + '模型✓' : '检查失败';
        }

        /* ---------------- 设置面板：配置卡片 ---------------- */
        function openCardPopover(profile, trigger) {
            const wasOpen = openCardMenuId === profile.id;
            closeCardMenu?.();
            if (wasOpen) return;
            const menu = $('<div class="aqs-card-popover" role="group" aria-label="站点操作"></div>');
            applyTheme(menu);
            menu.appendTo(document.documentElement);
            trigger.setAttribute('aria-expanded', 'true');
            openCardMenuId = profile.id;

            function position() {
                const { vw, vh, x, y } = viewportSize();
                const anchor = trigger.getBoundingClientRect();
                const scroll = trigger.closest('.aqs-settings-scroll')?.getBoundingClientRect();
                const top = Math.max(y + 4, scroll?.top ?? y + 4);
                const bottom = Math.min(y + vh - 4, scroll?.bottom ?? y + vh - 4);
                if (!trigger.isConnected || !anchor.width || anchor.bottom <= top || anchor.top >= bottom
                    || anchor.right <= x || anchor.left >= x + vw) {
                    close(false);
                    return;
                }
                menu.css('maxWidth', Math.max(1, vw - 8));
                const height = menu[0].scrollHeight;
                const below = bottom - anchor.bottom - 4;
                const above = anchor.top - top - 4;
                const up = height > below && above > below;
                const fits = height <= (up ? above : below);
                const maxHeight = Math.max(1, fits ? (up ? above : below) : vh - 8);
                const left = Math.max(x + 4, Math.min(anchor.right - menu[0].offsetWidth, x + vw - menu[0].offsetWidth - 4));
                const shownHeight = Math.min(height, maxHeight);
                const preferredTop = up ? anchor.top - shownHeight - 4 : anchor.bottom + 4;
                menu.toggleClass('aqs-popover-up', up).css({
                    maxHeight, left,
                    top: Math.max(y + 4, Math.min(preferredTop, y + vh - shownHeight - 4)),
                });
            }

            function outside(event) {
                if (!menu[0].contains(event.target) && !trigger.contains(event.target)) close(false);
            }
            function escape(event) {
                if (event.key !== 'Escape') return;
                event.stopImmediatePropagation();
                close(true);
            }
            function close(restore = false) {
                menu.remove();
                trigger.setAttribute('aria-expanded', 'false');
                closeCardMenu = undefined;
                openCardMenuId = undefined;
                refreshCardMenuStatus = undefined;
                document.removeEventListener('pointerdown', outside, true);
                document.removeEventListener('keydown', escape, true);
                window.removeEventListener('scroll', position, true);
                window.removeEventListener('resize', position);
                window.visualViewport?.removeEventListener('resize', position);
                window.visualViewport?.removeEventListener('scroll', position);
                if (restore && trigger.isConnected) trigger.focus({ preventScroll: true });
            }

            function action(label, run, extraClass = '', icon = '') {
                const button = $('<button type="button" class="aqs-popover-item"></button>').addClass(extraClass)
                    .on('click', (event) => { event.stopPropagation(); run(); }).appendTo(menu);
                if (icon) $('<i class="fa-solid" aria-hidden="true"></i>').addClass(icon).appendTo(button);
                $('<span></span>').text(label).appendTo(button);
                return button;
            }
            function showActions() {
                menu.empty();
                action('拉取勾选模型', () => { close(true); openProfileModelPicker(profile); }, '', 'fa-microchip');
                if (normalizeSource(profile.source) !== 'vertexai') {
                    const check = action('检查模型列表', () => { close(true); void checkProfile(profile); }, '', 'fa-wave-square');
                    refreshCardMenuStatus = () => check.prop('disabled', profileChecks.has(profile.id));
                    refreshCardMenuStatus();
                }
                action('删除站点', () => {
                    if (editingId === profile.id && formComposing) return;
                    close(true);
                    if (!confirm('确定删除「' + profile.name + '」' + (editingId === profile.id && formRevision !== cleanFormRevision ? '并放弃草稿' : '') + '？')) return;
                    if (editingId === profile.id) resetForm();
                    settings.profiles = settings.profiles.filter(p => p.id !== profile.id);
                    settings.recentProfiles = settings.recentProfiles.filter(id => id !== profile.id);
                    invalidateProfileCheck(profile);
                    delete settings.modelCollapsed[profile.id];
                    save();
                    renderAll();
                }, 'aqs-popover-danger', 'fa-trash-can');
                position();
            }
            closeCardMenu = close;
            menu.on('pointerdown mousedown touchstart click', event => event.stopPropagation());
            document.addEventListener('pointerdown', outside, true);
            document.addEventListener('keydown', escape, true);
            window.addEventListener('scroll', position, true);
            window.addEventListener('resize', position);
            window.visualViewport?.addEventListener('resize', position);
            window.visualViewport?.addEventListener('scroll', position);
            showActions();
            if (menu[0].isConnected && !window.matchMedia('(pointer: coarse)').matches) menu.children().first()[0]?.focus({ preventScroll: true });
        }

        function profileCard(p) {
            const source = normalizeSource(p.source);
            const authMode = normalizeVertexAuthMode(p.authMode);
            const models = profileModels(p);
            const card = $('<div class="aqs-card"></div>');
            const head = $('<div class="aqs-card-head"></div>').appendTo(card);
            $('<span class="aqs-card-name"></span>').text(p.name).appendTo(head);
            const formatLabel = profileFormatLabel(p);
            if (formatLabel) {
                $('<span class="aqs-badge aqs-source-badge"></span>').text(formatLabel).appendTo(head);
            }
            $('<button type="button" class="aqs-btn aqs-favorite"></button>')
                .attr({ 'aria-label': (p.favorite ? '取消收藏 ' : '收藏 ') + p.name, 'aria-pressed': String(Boolean(p.favorite)) })
                .text(p.favorite ? '★' : '☆').on('click', function () {
                    p.favorite = !p.favorite;
                    $(this).text(p.favorite ? '★' : '☆')
                        .attr({ 'aria-label': (p.favorite ? '取消收藏 ' : '收藏 ') + p.name, 'aria-pressed': String(p.favorite) });
                    save();
                    renderAll();
                }).appendTo(head);
            const buttons = $('<div class="aqs-card-btns"></div>').appendTo(head);
            $('<button type="button" class="aqs-btn aqs-btn-primary" title="切换到默认模型">使用</button>')
                .on('click', () => applyProfile(p)).appendTo(buttons);
            $('<button type="button" class="aqs-btn aqs-edit-btn" title="编辑" aria-label="编辑"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>')
                .on('click', () => {
                    if (formComposing || !confirmDiscardDraft()) return;
                    if (editingId === p.id) { resetForm(); renderList(); }
                    else startEdit(p);
                }).appendTo(buttons);
            $('<button type="button" class="aqs-btn" title="站点操作" aria-label="站点操作" aria-expanded="false">⋯</button>')
                .on('click', function () { openCardPopover(p, this); }).appendTo(buttons);

            const meta = $('<div class="aqs-card-meta"></div>').appendTo(card);
            const subtitle = source === 'vertexai'
                ? ('Vertex AI · ' + (authMode === 'express' ? 'Express' : 'Service Account') + (p.region ? ' · ' + p.region : ''))
                : p.url.replace(/^https?:\/\//, '');
            $('<span class="aqs-card-url"></span>').text(subtitle).appendTo(meta);
            if (models.length) $('<span class="aqs-chip aqs-chip-model"></span>').text(modelSummary(models)).attr('title', models.join('\n')).appendTo(meta);
            if (!(source === 'vertexai' && authMode === 'full') && !p.key) {
                const keyStatus = p.nativeKeyId ? '已绑定 TT 密钥（不可读）' : p.needsKey ? '待补密钥' : '无密钥';
                $('<span class="aqs-chip aqs-chip-dim"></span>').text(keyStatus).appendTo(meta);
            }
            if (source !== 'vertexai') $('<span class="aqs-chip aqs-chip-check" hidden></span>').appendTo(meta);
            $('<div class="aqs-card-edit-slot"></div>').appendTo(card);
            return card;
        }

        function groupNames() {
            const set = new Set();
            settings.profiles.forEach((p) => { if (p.group) set.add(p.group); });
            return [...set];
        }

        /* ---- 分组选择器：点选已有分组，或切到输入框新建，两种操作分离不打架 ---- */
        let groupPick = '';
        let groupTyping = false;

        function currentGroupValue() {
            return groupTyping ? String($('#aqs_group').val() || '').trim() : groupPick;
        }

        function setGroupState(pick, typing, typedVal) {
            formRevision++;
            groupPick = pick || '';
            groupTyping = !!typing;
            const input = $('#aqs_group');
            if (groupTyping) input.show().val(typedVal || '');
            else input.hide().val('');
            renderGroupPicker();
        }

        function renderGroupPicker() {
            const box = $('#aqs_group_picker');
            if (!box.length) return;
            box.empty();
            const names = groupNames();
            for (const g of names) {
                $('<button type="button" class="aqs-gchip"></button>').text(g)
                    .toggleClass('aqs-gchip-on', !groupTyping && groupPick === g)
                    .on('click', () => {
                        if (!groupTyping && groupPick === g) setGroupState('', false);
                        else setGroupState(g, false);
                    })
                    .appendTo(box);
            }
            $('<button type="button" class="aqs-gchip aqs-gchip-add"><i class="fa-solid fa-plus"></i>&nbsp;新分组</button>')
                .toggleClass('aqs-gchip-on', groupTyping)
                .on('click', () => {
                    if (groupTyping) { setGroupState('', false); return; }
                    setGroupState('', true);
                    setTimeout(() => $('#aqs_group').trigger('focus'), 60);
                })
                .appendTo(box);
        }

        const drawerGroups = new Map();
        const drawerCards = new Map();
        let formOpen = false;
        let cleanFormRevision = 0;
        let formComposing = false;
        let closeCardMenu;
        let openCardMenuId;
        let refreshCardMenuStatus;

        function updateCardCheck(p) {
            const status = drawerCards.get(p.id)?.card.find('.aqs-chip-check');
            const checking = profileChecks.has(p.id);
            status?.text(checkLabel(p)).prop('hidden', !p.lastCheck && !checking)
                .toggleClass('aqs-ok', !checking && p.lastCheck?.ok === true)
                .toggleClass('aqs-err', !checking && p.lastCheck?.ok === false);
            if (openCardMenuId === p.id) refreshCardMenuStatus?.();
        }

        function makeGroupBox(name) {
            const box = $('<div class="aqs-group"></div>');
            const head = $('<button type="button" class="aqs-group-head aqs-btn"></button>').appendTo(box);
            $('<i class="fa-regular fa-folder" aria-hidden="true"></i>').appendTo(head);
            $('<span class="aqs-group-name"></span>').text(name).appendTo(head);
            $('<i class="fa-solid fa-chevron-down aqs-group-chevron" aria-hidden="true"></i>').appendTo(head);
            const count = $('<span class="aqs-group-count"></span>').appendTo(head);
            const body = $('<div class="aqs-group-body"></div>').appendTo(box);
            head.on('click', () => {
                if (searchQuery || drawerCards.get(editingId)?.group === name) return;
                const scroll = box.closest('.aqs-settings-scroll')[0];
                const top = scroll.scrollTop;
                const collapsed = !box.hasClass('aqs-collapsed');
                settings.groupCollapsed[name] = collapsed;
                save();
                box.toggleClass('aqs-collapsed', collapsed);
                head.attr('aria-expanded', String(!collapsed));
                head.toggleClass('aqs-group-current', collapsed && Boolean(body.children('.aqs-active').length));
                body.toggle(!collapsed);
                const previous = box.data('scrollBeforeCollapse');
                scroll.scrollTop = !collapsed && previous?.clamped === top ? previous.top : top;
                if (collapsed) box.data('scrollBeforeCollapse', { top, clamped: scroll.scrollTop });
                else box.removeData('scrollBeforeCollapse');
            });
            return { box, head, count, body };
        }

        function renderList() {
            const list = $('#aqs_profile_list');
            if (!list.length) return;
            const activeCard = drawerCards.get(editingId);
            const activeId = currentProfile()?.id;
            const filtered = settings.profiles.filter(p => p.id === editingId || matchSearch(p));
            const visible = new Set(filtered.map(p => p.id));
            const groupInfo = new Map();

            for (const [id, entry] of drawerCards) {
                if (visible.has(id) || id === editingId) continue;
                entry.card.remove();
                drawerCards.delete(id);
            }

            for (const p of filtered) {
                let entry = drawerCards.get(p.id);
                // Keep the active editor's card and group mounted while the draft is open.
                const group = p.id === editingId && entry ? entry.group : (p.group || '');
                let target = list;
                if (group) {
                    let section = drawerGroups.get(group);
                    if (!section) {
                        section = makeGroupBox(group);
                        drawerGroups.set(group, section);
                        section.box.appendTo(list);
                    }
                    target = section.body;
                    const stats = groupInfo.get(group) || { count: 0, active: false, editing: false };
                    stats.count++;
                    stats.active ||= p.id === activeId;
                    stats.editing ||= p.id === editingId;
                    groupInfo.set(group, stats);
                }
                const active = p.id === activeId;
                const snapshot = JSON.stringify([p.name, p.url, p.source, p.authMode, p.region, p.apiFormat,
                    Boolean(p.key), p.nativeKeyId, p.needsKey, p.favorite, profileModels(p)]);
                if (!entry || (p.id !== editingId && (entry.profile !== p || entry.snapshot !== snapshot || entry.group !== group))) {
                    const card = profileCard(p);
                    if (entry?.card[0].parentNode === target[0]) entry.card.replaceWith(card);
                    else {
                        entry?.card.remove();
                        if (!group && list.children('.aqs-group').length) card.insertBefore(list.children('.aqs-group').first());
                        else card.appendTo(target);
                    }
                    entry = { card, profile: p, snapshot, group };
                    drawerCards.set(p.id, entry);
                }
                entry.card.toggleClass('aqs-active', active);
                updateCardCheck(p);
            }
            if (activeCard?.group && !groupInfo.has(activeCard.group) && !visible.has(editingId)) {
                groupInfo.set(activeCard.group, { count: 1, active: false, editing: true });
            }
            for (const [name, section] of drawerGroups) {
                const stats = groupInfo.get(name);
                if (!stats) {
                    section.box.remove();
                    drawerGroups.delete(name);
                    continue;
                }
                const collapsed = !searchQuery && !stats.editing && Boolean(settings.groupCollapsed[name]);
                section.box.toggleClass('aqs-collapsed', collapsed);
                section.head.attr('aria-expanded', String(!collapsed)).attr('aria-disabled', String(Boolean(searchQuery) || stats.editing));
                section.body.toggle(!collapsed);
                section.head.toggleClass('aqs-group-current', collapsed && stats.active);
                section.count.text(stats.count);
            }
            let empty = list.children('.aqs-empty');
            if (!empty.length) empty = $('<div class="aqs-empty"></div>').appendTo(list);
            empty.text(searchQuery ? '没有匹配「' + searchQuery + '」的站点' : '还没有站点，点击「新增」添加。')
                .prop('hidden', Boolean(filtered.length || activeCard));
            if (!formOpen) renderGroupPicker();
            if (openCardMenuId && !drawerCards.get(openCardMenuId)?.card.find('[aria-expanded="true"]').length) closeCardMenu?.();
        }

        /* renderAll 在快捷面板段重定义，同步刷新嵌入面板 */

        /* ---------------- 表单 ---------------- */
        function refreshFormKeyState() {
            const field = $('#aqs_key');
            const isVertex = normalizeSource($('#aqs_source').val()) === 'vertexai';
            if (isVertex) {
                field.attr('placeholder', '输入 Vertex Express API Key (如 AQ.Ab8...)');
                const visible = field.attr('type') !== 'password';
                $('#aqs_key_toggle').prop('disabled', false).attr('aria-pressed', String(visible))
                    .text(visible ? '隐藏' : '显示');
                return;
            }
            const profile = settings.profiles.find((p) => p.id === editingId && normalizeSource(p.source) === 'custom' && normalizeApiBaseUrl(p.url) === formUrl());
            const bound = Boolean(profile?.nativeKeyId && !String(field.val() || '').trim());
            if (bound) field.attr('type', 'password');
            field.attr('placeholder', bound ? 'TT 已绑定密钥（明文不可读）' : '输入站点密钥');
            const visible = field.attr('type') !== 'password';
            $('#aqs_key_toggle').prop('disabled', bound).attr('aria-pressed', String(visible))
                .text(bound ? '不可显示' : visible ? '隐藏' : '显示');
            $('#aqs_form_hint').text(bound ? '已绑定 TT 密钥，只保存本机引用，明文不可读；切换时会自动使用。输入新 Key 可替换绑定。'
                : profile?.needsKey && !field.val() ? '此站点缺少可用密钥，请绑定或补填。' : '');
        }

        function syncFormVisibility() {
            const source = normalizeSource($('#aqs_source').val());
            const isVertex = source === 'vertexai';
            const authMode = normalizeVertexAuthMode($('#aqs_vertexai_auth_mode').val());
            const isExpress = isVertex && authMode === 'express';

            $('#aqs_url_field').toggle(!isVertex);
            $('#aqs_url').prop('required', !isVertex);
            $('#aqs_api_format_field').toggle(!isVertex);
            $('#aqs_fetch_models').text(isVertex ? '选择模型' : '获取模型');

            $('#aqs_vertexai_auth_field').toggle(isVertex);
            $('#aqs_vertexai_region_field').toggle(isVertex);
            $('#aqs_vertexai_sa_hint').toggle(isVertex && !isExpress);

            $('#aqs_key_field').toggle(!isVertex || isExpress);
            $('#aqs_name').attr('placeholder', isVertex ? '例如 Vertex Pro' : '留空则用域名');
            refreshFormKeyState();
        }

        function confirmDiscardDraft() {
            return !formOpen || formRevision === cleanFormRevision || confirm('放弃未保存的站点修改？');
        }

        function openCreateForm() {
            if (formComposing || !confirmDiscardDraft()) return;
            resetForm();
            formOpen = true;
            $('#aqs_form_shell').prop('hidden', false);
            $('#aqs_cancel_edit').show();
            cleanFormRevision = formRevision;
            renderList();
            $('.aqs-settings-scroll').scrollTop(0);
            syncAddBtn();
        }

        function syncAddBtn() {
            const open = formOpen && !editingId;
            $('#aqs_add_btn').toggleClass('aqs-btn-primary', !open).text(open ? '× 收起' : '+ 新增');
        }

        function startEdit(p) {
            formRevision++;
            const oldId = editingId;
            if (oldId && oldId !== p.id) $('#aqs_form_shell').appendTo('#aqs_create_slot');
            editingId = p.id;
            if (p.group) settings.groupCollapsed[p.group] = false;
            if (!drawerCards.has(p.id)) renderList();
            formOpen = true;
            const slot = drawerCards.get(p.id)?.card.find('.aqs-card-edit-slot');
            const shell = $('#aqs_form_shell');
            if (slot?.length && shell[0].parentNode !== slot[0]) shell.appendTo(slot);
            shell.prop('hidden', false);
            const source = normalizeSource(p.source);
            $('#aqs_source').val(source);
            $('#aqs_vertexai_auth_mode').val(normalizeVertexAuthMode(p.authMode));
            $('#aqs_vertexai_region').val(normalizeRegion(p.region));
            $('#aqs_name').val(p.name);
            $('#aqs_url').val(source === 'vertexai' ? '' : p.url);
            $('#aqs_key').val(p.key || '').attr('type', 'password');
            $('#aqs_api_format').val(formatInfo(p.apiFormat).value);
            syncFormVisibility();
            $('#aqs_model').val(profileModels(p).join('\n'));
            if (p.group && groupNames().includes(p.group)) setGroupState(p.group, false);
            else if (p.group) setGroupState('', true, p.group);
            else setGroupState('', false);
            $('#aqs_form_title').text('编辑：' + p.name);
            $('#aqs_save').html('<i class="fa-solid fa-floppy-disk"></i> 保存修改');
            $('#aqs_cancel_edit').show();
            cleanFormRevision = formRevision;
            renderList();
            syncAddBtn();
        }

        function resetForm() {
            formRevision++;
            formOpen = false;
            formComposing = false;
            $('#aqs_form_shell').prop('hidden', true).appendTo('#aqs_create_slot');
            editingId = null;
            $('#aqs_source').val('custom');
            $('#aqs_vertexai_auth_mode').val('full');
            $('#aqs_name, #aqs_url, #aqs_key, #aqs_model, #aqs_vertexai_region').val('');
            $('#aqs_key').attr('type', 'password').attr('placeholder', '输入站点密钥');
            $('#aqs_key_toggle').attr('aria-pressed', 'false').text('显示').prop('disabled', false);
            $('#aqs_api_format').val(DEFAULT_CUSTOM_FORMAT);
            $('#aqs_form_hint').text('');
            syncFormVisibility();
            setGroupState('', false);
            $('#aqs_form_title').text('新增站点');
            $('#aqs_save').html('<i class="fa-solid fa-plus"></i> 保存站点');
            $('#aqs_cancel_edit').hide();
            syncAddBtn();
        }

        function formUrl() {
            return normalizeApiBaseUrl($('#aqs_url').val());
        }

        function captureNativeBindingDraft(snap) {
            const name = String($('#aqs_name').val() || '').trim();
            const url = formUrl();
            const key = String($('#aqs_key').val() || '').trim();
            const models = splitModelValues($('#aqs_model').val());
            const group = currentGroupValue();
            const hasDraft = Boolean(editingId || name || url || key || models.length || group);
            const apiFormat = formatInfo(snap.apiFormat).value;
            const matching = settings.profiles.filter(p => normalizeApiBaseUrl(p.url) === snap.url
                && formatInfo(p.apiFormat).value === apiFormat);
            if (!hasDraft) {
                if (matching.length > 1) return { error: '当前地址有多个站点，请先在列表中打开要绑定的那一个。' };
                return { profileId: matching[0]?.id || '', draft: null };
            }
            if (url !== snap.url || formatInfo($('#aqs_api_format').val()).value !== apiFormat) {
                return { error: '表单中的地址或接口格式与 TT 当前连接不一致，请先保存/取消后再绑定。' };
            }
            const editing = editingId ? settings.profiles.find(p => p.id === editingId) : null;
            if (editingId && !editing) return { error: '正在编辑的站点已不存在，请重新打开后再绑定。' };
            const duplicate = name ? settings.profiles.find(p => p.name === name && p.id !== editingId) : null;
            if (duplicate) return { error: '已有同名站点，请打开该站点编辑，或为新站点改名。' };
            if (!editing && !name && matching.length > 1) return { error: '当前地址有多个站点，请先打开要绑定的站点，或为新站点命名。' };
            const target = editing || (!name && matching.length === 1 ? matching[0] : null);
            const selectedModels = !editing && !models.length && target ? profileModels(target) : models;
            return {
                profileId: target?.id || '',
                draft: {
                    name: name || target?.name || uniqueProfileName(profileNameFromUrl(snap.url)),
                    model: selectedModels[0] || '',
                    models: selectedModels,
                    group: !editing && !group ? target?.group || '' : group,
                },
            };
        }

        async function onSave(useNow = false) {
            if (formComposing) return;
            if (bindingBusy) { describeNativeSync('正在绑定密钥，请稍候再保存。'); return; }
            if (applyBusy) return;
            const source = normalizeSource($('#aqs_source').val());
            const models = splitModelValues($('#aqs_model').val());
            const model = models[0] || '';
            const group = currentGroupValue();

            let edits;
            if (source === 'vertexai') {
                const authMode = normalizeVertexAuthMode($('#aqs_vertexai_auth_mode').val());
                const region = normalizeRegion($('#aqs_vertexai_region').val());
                const key = authMode === 'express' ? String($('#aqs_key').val() || '').trim() : '';
                const defaultName = authMode === 'express' ? 'Vertex Express' : 'Vertex SA';
                const name = String($('#aqs_name').val() || '').trim() || uniqueProfileName(defaultName);
                edits = {
                    name,
                    source: 'vertexai',
                    authMode,
                    region,
                    url: '',
                    key,
                    model,
                    models,
                    group,
                    apiFormat: DEFAULT_CUSTOM_FORMAT,
                };
            } else {
                const url = formUrl();
                const name = String($('#aqs_name').val() || '').trim()
                    || (validApiUrl(url) ? uniqueProfileName(profileNameFromUrl(url)) : '');
                const key = String($('#aqs_key').val() || '').trim();
                const apiFormat = formatInfo($('#aqs_api_format').val()).value;

                if (!validApiUrl(url)) {
                    $('#aqs_form_hint').text('请输入有效的 HTTP(S) API 地址。');
                    $('#aqs_url')[0].focus();
                    return;
                }
                edits = {
                    name,
                    source: 'custom',
                    authMode: 'full',
                    region: '',
                    url,
                    key,
                    model,
                    models,
                    group,
                    apiFormat,
                };
            }

            let saved;
            const name = edits.name;
            const update = (profile) => {
                if (edits.source === 'vertexai') {
                    const next = { ...edits, nativeKeyId: '' };
                    if (!sameConnection(profile, next)) invalidateProfileCheck(profile);
                    return Object.assign(profile, next, {
                        needsKey: edits.authMode === 'express' && !edits.key,
                    });
                }
                const url = edits.url;
                const key = edits.key;
                const sameUrl = normalizeSource(profile.source) === 'custom' && normalizeApiBaseUrl(profile.url) === url;
                const hadCredential = Boolean(profile.key || profile.nativeKeyId);
                const nativeKeyId = !key && sameUrl ? profile.nativeKeyId || '' : '';
                const needsKey = !key && !nativeKeyId && (profile.needsKey === true || (!sameUrl && hadCredential));
                const next = { ...edits, nativeKeyId };
                if (!sameConnection(profile, next)) invalidateProfileCheck(profile);
                return Object.assign(profile, next, { needsKey });
            };

            if (editingId) {
                const p = settings.profiles.find((x) => x.id === editingId);
                if (!p) { resetForm(); return; }
                const dup = settings.profiles.find((x) => x.name === name && x.id !== editingId);
                if (dup) { toastr.warning('已存在同名站点「' + name + '」'); return; }
                saved = update(p);
                toastr.success('已更新「' + name + '」');
            } else {
                const dup = settings.profiles.find((x) => x.name === name);
                if (dup) {
                    if (!confirm('已存在同名站点「' + name + '」，覆盖它吗？')) return;
                    saved = update(dup);
                    toastr.success('已覆盖「' + name + '」');
                } else {
                    saved = { id: uid(), ...edits };
                    settings.profiles.push(saved);
                    toastr.success('已保存「' + name + '」');
                }
            }
            save();
            resetForm();
            renderAll();
            if (useNow) await applyProfile(saved);
        }

        /* ---------------- 导入 / 导出 ---------------- */
        function exportProfiles(includeKeys = false) {
            if (!settings.profiles.length) { toastr.warning('没有可导出的站点'); return; }
            if (includeKeys && !confirm('完整备份包含明文 API Key。确认导出？')) return;
            const profiles = settings.profiles.map(({ key, nativeKeyId, lastCheck, ...profile }) => {
                const needsKey = Boolean(nativeKeyId || profile.needsKey || (!includeKeys && key));
                return includeKeys ? { ...profile, key, needsKey } : { ...profile, needsKey };
            });
            const data = JSON.stringify({ app: EXT_NAME, version: VERSION, includesKeys: includeKeys, profiles }, null, 2);
            const blob = new Blob([data], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = includeKeys ? 'st-api-switcher-full-backup.json' : 'st-api-switcher-profiles.json';
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            toastr.info(includeKeys ? '完整备份包含明文 Key，请妥善保管' : '已导出站点配置，未包含 Key', '已导出');
        }

        function importProfiles(file) {
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const data = JSON.parse(String(reader.result));
                    const arr = Array.isArray(data) ? data : data?.profiles;
                    if (!Array.isArray(arr)) throw new Error('文件格式不正确');
                    let added = 0, updated = 0;
                    for (const item of arr) {
                        if (!item || typeof item.name !== 'string') continue;
                        const source = normalizeSource(item.source);
                        const models = splitModelValues(item.model, item.models);
                        let clean;
                        if (source === 'vertexai') {
                            const authMode = normalizeVertexAuthMode(item.authMode);
                            clean = {
                                name: String(item.name || '').trim(),
                                source: 'vertexai',
                                authMode,
                                region: normalizeRegion(item.region),
                                url: '',
                                model: models[0] || '',
                                models,
                                group: typeof item.group === 'string' ? item.group.trim() : '',
                                apiFormat: DEFAULT_CUSTOM_FORMAT,
                            };
                            if (!clean.name) continue;
                        } else {
                            if (typeof item.url !== 'string') continue;
                            clean = {
                                name: String(item.name || '').trim(),
                                source: 'custom',
                                authMode: 'full',
                                region: '',
                                url: normUrl(item.url),
                                model: models[0] || '',
                                models,
                                group: typeof item.group === 'string' ? item.group.trim() : '',
                                apiFormat: formatInfo(item.apiFormat).value,
                            };
                            if (!clean.name || !clean.url || !validApiUrl(clean.url)) continue;
                        }
                        const dup = settings.profiles.find((x) => x.name === clean.name);
                        if (typeof item.favorite === 'boolean') clean.favorite = item.favorite;
                        const rawKey = item.key !== undefined ? item.key : item.apiKey;
                        if (source === 'vertexai') {
                            clean.nativeKeyId = '';
                            if (clean.authMode === 'express') {
                                clean.key = typeof rawKey === 'string' ? rawKey : '';
                                clean.needsKey = !clean.key && item.needsKey === true;
                            } else {
                                clean.key = '';
                                clean.needsKey = false;
                            }
                        } else if (typeof rawKey === 'string') {
                            clean.key = rawKey;
                            if (rawKey || !dup || normUrl(dup.url) !== clean.url) clean.nativeKeyId = '';
                            clean.needsKey = !rawKey && item.needsKey === true;
                        } else if (!dup || normUrl(dup.url) !== clean.url) {
                            clean.key = '';
                            clean.nativeKeyId = '';
                            clean.needsKey = item.needsKey === true;
                        }
                        if (dup) {
                            if (!sameConnection(dup, { ...dup, ...clean })) invalidateProfileCheck(dup);
                            Object.assign(dup, clean);
                            updated++;
                        } else { settings.profiles.push({ id: uid(), ...clean }); added++; }
                    }
                    save();
                    renderAll();
                    toastr.success(`新增 ${added} 个，更新 ${updated} 个`, '导入完成');
                } catch (err) {
                    toastr.error(String(err && err.message || err), '导入失败');
                }
            };
            reader.onerror = () => toastr.error('无法读取备份文件', '导入失败');
            reader.readAsText(file);
        }

        /* ---------------- 快捷面板 / 插头嵌入 ---------------- */
        const foldedQuickGroups = new Set();
        const quickGroupKey = (profile) => profile.favorite ? 'favorites' : 'group:' + (profile.group || '');
        const quickListViews = new WeakMap();

        function buildProfileItems($root, surface) {
            const root = $root[0];
            if (!root) return;
            const top = $root.scrollTop();
            const filtered = profileFilterList().filter(matchSearch);
            if (!filtered.length) {
                quickListViews.delete(root);
                $root.empty();
                const message = searchQuery ? '没有匹配「' + searchQuery + '」的站点'
                    : !settings.profiles.length ? '先去扩展设置里添加站点'
                    : settings.quickFilter === 'recent' ? '还没有最近使用的站点，切换后会显示在这里'
                    : settings.quickFilter === 'favorites' ? '还没有收藏站点，可在设置里的站点卡片点 ☆'
                    : '没有站点';
                $root.append($('<div class="aqs-empty"></div>').text(message));
                return;
            }

            const activeId = currentProfile()?.id;
            const activeModel = currentModel();
            const searching = Boolean(searchQuery);
            const entries = filtered.map((profile) => {
                const group = quickGroupKey(profile);
                const name = profile.favorite ? '收藏' : profile.group;
                const collapsed = Boolean(name && !searching && foldedQuickGroups.has(group));
                return {
                    profile, group, name, collapsed,
                    models: profileModels(profile),
                    folded: isModelFolded(profile),
                    badge: profileFormatLabel(profile),
                };
            });
            // Reuse the buttons when only the active site or model changes so their CSS transitions can run.
            const layout = JSON.stringify([searching, entries.map(({ profile, group, name, collapsed, models, folded, badge }) => [
                profile.id, profile.name, group, name, collapsed, models, folded, badge,
            ])]);
            const previous = quickListViews.get(root);
            if (previous?.layout === layout && filtered.every((profile, index) => profile === previous.profiles[index])) {
                previous.updateSelection(activeId, activeModel);
                return;
            }

            $root.empty();
            const siteRows = [];
            const bindQpClick = (item, handler) => {
                item.on('pointerdown mousedown touchstart click', async (e) => {
                    // down 阶段只拦冒泡，避免魔法棒菜单被当成点外部关掉；勿 preventDefault，否则手机可能不出 click
                    e.stopPropagation();
                    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
                    if (e.type !== 'click') return;
                    e.preventDefault();
                    await handler(e);
                });
            };

            const addItem = ({ profile: p, name, models, folded, badge }) => {
                const multi = models.length > 1;
                const grouped = Boolean(name);
                const item = $('<button type="button" class="aqs-qp-item"></button>')
                    .toggleClass('aqs-has-models', multi);
                const main = $('<span class="aqs-qp-main"></span>').appendTo(item);
                const nameRow = $('<span class="aqs-qp-name-row"></span>').appendTo(main);
                $('<span class="aqs-qp-name"></span>').text(p.name).appendTo(nameRow);
                if (badge) {
                    $('<span class="aqs-source-badge aqs-qp-source-badge"></span>').text(badge).appendTo(nameRow);
                }
                if (p.favorite) $('<span class="aqs-qp-favorite" aria-hidden="true">★</span>').appendTo(item);
                const modelLabel = models.length
                    ? $('<span class="aqs-qp-model"></span>').attr('title', models.join('\n')).appendTo(main)[0]
                    : null;
                if (multi) {
                    $('<span class="aqs-qp-chevron"></span>').html('<i class="fa-solid ' + (folded ? 'fa-chevron-right' : 'fa-chevron-down') + '"></i>').appendTo(item);
                    item.attr({ title: '展开 / 折叠模型：' + p.name, 'aria-expanded': String(!folded) });
                    bindQpClick(item, async () => {
                        toggleModelFold(p);
                        if (surface === 'quick') {
                            renderQuickPanel();
                            requestAnimationFrame(() => layoutQuickPanel(document.getElementById('aqs_wand_btn')));
                        } else renderApiEmbed();
                    });
                } else {
                    item.attr('title', models[0] ? (p.name + ' · ' + models[0]) : p.name);
                    bindQpClick(item, async () => applyProfile(p, models[0] || undefined));
                }
                const row = $('<div class="aqs-quick-site"></div>')
                    .toggleClass('aqs-grouped', grouped)
                    .attr('data-profile-id', p.id)
                    .append(item)
                    .appendTo($root);
                const use = $('<button type="button" class="aqs-btn aqs-quick-use"></button>')
                    .html(ICON_SVG.plug)
                    .attr({ 'aria-label': '使用默认模型：' + p.name, title: '切到默认模型' })
                    .appendTo(row);
                bindQpClick(use, async () => applyProfile(p, models[0] || undefined));

                const choices = [];
                if (multi && !folded) {
                    const modelList = $('<div class="aqs-qp-model-list"></div>')
                        .toggleClass('aqs-grouped', grouped).attr('data-cols', settings.quickModelCols);
                    for (const m of models) {
                        const choice = $('<button type="button" class="aqs-qp-item aqs-qp-model-choice"></button>')
                            .attr('title', '切换到：' + p.name + ' · ' + m);
                        const choiceMain = $('<span class="aqs-qp-main"></span>').appendTo(choice);
                        $('<span class="aqs-qp-name"></span>').text(m).appendTo(choiceMain);
                        bindQpClick(choice, async () => applyProfile(p, m));
                        modelList.append(choice);
                        choices.push(choice);
                    }
                    $root.append(modelList);
                }
                siteRows.push({ id: p.id, item, modelLabel, models, choices });
            };

            let lastGroup = null;
            let groupHeadingCount = 0;
            for (const entry of entries) {
                const { name, group, collapsed } = entry;
                if (name && group !== lastGroup) {
                    const headingIndex = groupHeadingCount++;
                    const heading = $('<button type="button" class="aqs-btn aqs-qp-group"></button>')
                        .attr({ 'aria-expanded': String(!collapsed), 'aria-disabled': String(Boolean(searchQuery)) })
                        .appendTo($root);
                    $('<i class="fa-regular fa-folder" aria-hidden="true"></i>').appendTo(heading);
                    $('<span></span>').text(name).appendTo(heading);
                    $('<i class="fa-solid fa-chevron-down aqs-group-chevron" aria-hidden="true"></i>').appendTo(heading);
                    bindQpClick(heading, () => {
                        if (searchQuery) return;
                        if (collapsed) foldedQuickGroups.delete(group);
                        else foldedQuickGroups.add(group);
                        renderAll();
                        const headings = $root.children('.aqs-qp-group');
                        headings.eq(headingIndex).trigger('focus');
                        if (surface === 'quick') layoutQuickPanel(document.getElementById('aqs_wand_btn'));
                    });
                }
                if (!collapsed) addItem(entry);
                lastGroup = group;
            }

            const updateSelection = (siteId, model) => {
                for (const { id, item, modelLabel, models, choices } of siteRows) {
                    const selected = id === siteId;
                    item.toggleClass('aqs-active', selected).attr('aria-current', selected ? 'true' : null);
                    if (modelLabel) {
                        const text = selected && model ? model : models[0];
                        if (modelLabel.textContent !== text) modelLabel.textContent = text;
                    }
                    choices.forEach((choice, index) => {
                        const current = selected && models[index] === model;
                        choice.toggleClass('aqs-active', current).attr('aria-current', current ? 'true' : null);
                    });
                }
            };
            quickListViews.set(root, { layout, profiles: filtered, updateSelection });
            updateSelection(activeId, activeModel);
            $root.scrollTop(top);
        }

        function layoutQuickPanel(anchorEl) {
            const panel = $('#aqs_quick_panel');
            const el = panel[0];
            if (!el || !panel.is(':visible')) return;
            if (el.parentElement !== document.documentElement) {
                document.documentElement.appendChild(el);
            }

            const { vw, vh, x, y } = viewportSize();
            const isPhone = vw < 640;
            const isTablet = !isPhone && (vw < 1100 || window.matchMedia('(pointer: coarse)').matches);
            const pad = isPhone ? 8 : 12;
            const gap = 8;

            // 清掉 CSS 默认 bottom/left/animation/transform，避免和 top 打架、被菜单半透明层盖住
            for (const [property, value] of Object.entries({
                display: 'flex', 'flex-direction': 'column', position: 'fixed', 'z-index': '2147483646', visibility: 'visible',
                opacity: '1', 'pointer-events': 'auto', 'box-sizing': 'border-box', transform: 'none',
                animation: 'none', margin: '0', isolation: 'isolate', bottom: 'auto', right: 'auto',
            })) el.style.setProperty(property, value, 'important');

            const maxW = Math.max(1, Math.min(isPhone ? 360 : (isTablet ? 400 : 420), vw - pad * 2));
            const minW = Math.min(260, maxW);
            const maxH = Math.max(1, Math.min(Math.max(190, Math.round(vh * 0.55)), vh - pad * 2));
            el.style.setProperty('width', maxW + 'px', 'important');
            el.style.setProperty('min-width', minW + 'px', 'important');
            el.style.setProperty('max-width', maxW + 'px', 'important');
            el.style.setProperty('max-height', maxH + 'px', 'important');
            el.style.setProperty('overflow-y', 'hidden', 'important');
            el.style.setProperty('overflow-x', 'hidden', 'important');
            el.style.setProperty('-webkit-overflow-scrolling', 'touch', 'important');
            el.style.setProperty('overscroll-behavior', 'contain', 'important');
            el.style.setProperty('touch-action', 'pan-y', 'important');

            // 临时放到安全区再量高，避免 hidden/动画未完成时高度飘
            el.style.setProperty('top', pad + 'px', 'important');
            el.style.setProperty('left', pad + 'px', 'important');
            void el.offsetHeight;
            const ph = Math.min(el.offsetHeight || maxH, maxH);
            const pw = el.offsetWidth || maxW;

            let menuRect = null;
            if (anchorEl && anchorEl.getBoundingClientRect) {
                try {
                    const menu = (anchorEl.closest && anchorEl.closest(
                        '#extensionsMenu, #extensions_menu, .extensions_menu, .list-group, [id*="extensionsMenu"]'
                    )) || anchorEl;
                    menuRect = menu.getBoundingClientRect();
                } catch {
                    menuRect = anchorEl.getBoundingClientRect();
                }
            }

            if (menuRect) menuRect = { width: menuRect.width, left: menuRect.left - x, right: menuRect.right - x,
                top: menuRect.top - y, bottom: menuRect.bottom - y };
            let top;
            let left;
            if (menuRect && menuRect.width) {
                const rightOf = menuRect.right + gap;
                const leftOf = menuRect.left - pw - gap;
                const below = menuRect.bottom + gap;
                const above = menuRect.top - ph - gap;
                // 优先：菜单右侧（平板最容易被菜单半透明层盖住的就是「叠在菜单上」）
                if (rightOf + pw <= vw - pad) {
                    left = rightOf;
                    top = Math.max(pad, Math.min(menuRect.top, vh - ph - pad));
                } else if (below + Math.min(ph, 120) <= vh - pad) {
                    // 菜单下方：整块躲开菜单纵向范围
                    left = Math.max(pad, Math.min(menuRect.left, vw - pw - pad));
                    top = below;
                } else if (leftOf >= pad) {
                    left = leftOf;
                    top = Math.max(pad, Math.min(menuRect.top, vh - ph - pad));
                } else if (above >= pad) {
                    left = Math.max(pad, Math.min(menuRect.left, vw - pw - pad));
                    top = above;
                } else {
                    left = pad;
                    top = Math.max(pad, Math.min(vh - ph - pad, below));
                }
            } else {
                top = Math.max(pad, vh - ph - (isPhone ? 88 : 96));
                left = pad;
            }

            top = Math.max(pad, Math.min(top, vh - Math.min(ph, maxH) - pad));
            left = Math.max(pad, Math.min(left, vw - pw - pad));

            // 最后再做一次与菜单矩形的碰撞检测；仍重叠则硬推到右侧/下方
            if (menuRect && menuRect.width) {
                const intersects = !(
                    left + pw <= menuRect.left - 2 ||
                    left >= menuRect.right + 2 ||
                    top + ph <= menuRect.top - 2 ||
                    top >= menuRect.bottom + 2
                );
                if (intersects) {
                    if (menuRect.right + gap + pw <= vw - pad) {
                        left = menuRect.right + gap;
                        top = Math.max(pad, Math.min(menuRect.top, vh - ph - pad));
                    } else if (menuRect.bottom + gap + Math.min(ph, 140) <= vh - pad) {
                        top = menuRect.bottom + gap;
                        left = Math.max(pad, Math.min(left, vw - pw - pad));
                    } else {
                        // 实在挤：贴视口右下，仍保持最高 z-index
                        left = Math.max(pad, vw - pw - pad);
                        top = Math.max(pad, vh - ph - pad);
                    }
                    top = Math.max(pad, Math.min(top, vh - Math.min(ph, maxH) - pad));
                    left = Math.max(pad, Math.min(left, vw - pw - pad));
                }
            }

            el.style.setProperty('top', Math.round(y + top) + 'px', 'important');
            el.style.setProperty('left', Math.round(x + left) + 'px', 'important');
            el.style.setProperty('right', 'auto', 'important');
            el.style.setProperty('bottom', 'auto', 'important');
            el.setAttribute('data-aqs-qp-layout', vw + 'x' + vh + '@' + Math.round(top) + ',' + Math.round(left));
        }

        function openQuickPanel(anchorEl) {
            const panel = $('#aqs_quick_panel');
            if (!panel.length) return;
            // 先抬到 html 根再渲染/显示，避免第一次打开仍在 body 里被菜单层盖住
            if (panel[0].parentElement !== document.documentElement) {
                document.documentElement.appendChild(panel[0]);
            }
            renderQuickPanel();
            panel.css('display', 'flex');
            const relayout = () => {
                try { layoutQuickPanel(anchorEl); } catch (e) { console.error('[API快切] qp layout', e); }
            };
            relayout();
            requestAnimationFrame(() => {
                relayout();
                requestAnimationFrame(relayout);
            });
            // 触屏/WebView 首帧内容高度常偏小，多拍几次消除「点一次歪、点两次才正」
            setTimeout(relayout, 16);
            setTimeout(relayout, 50);
            setTimeout(relayout, 120);
            setTimeout(relayout, 280);
            setTimeout(relayout, 480);
        }

        function closeQuickPanel() {
            const panel = $('#aqs_quick_panel');
            if (!panel.length || !panel.is(':visible')) return;
            panel[0].style.removeProperty('display');
            panel.hide();
        }

        function addSearch(host, surface) {
            const bar = $('<div class="aqs-search-bar"></div>');
            if (surface === 'embed') bar.attr('id', 'aqs_embed_search');
            if (surface === 'quick') bar.addClass('aqs-qp-search');
            const searchLabel = surface === 'settings' ? '搜索站点' : '搜索站点或模型';
            const input = $('<input class="text_pole aqs-search-input" type="search" autocomplete="off">')
                .attr({ placeholder: searchLabel + '…', 'aria-label': searchLabel }).val(searchQuery);
            const clear = $('<button type="button" class="aqs-btn aqs-search-clear" aria-label="清除搜索"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>');
            bar.append(input, clear);
            host.append(bar);
            clear.toggle(Boolean(searchQuery));
            const update = () => {
                const next = String(input.val() || '');
                if (next.trim() === searchQuery) return;
                searchQuery = next.trim();
                for (const field of document.querySelectorAll('.aqs-search-input')) {
                    if (field !== input[0]) field.value = searchQuery;
                }
                $('.aqs-search-clear').toggle(Boolean(searchQuery));
                renderAll();
                layoutQuickPanel(document.getElementById('aqs_wand_btn'));
            };
            input.on('input.aqs', (event) => { if (!event.originalEvent?.isComposing) update(); });
            input.on('compositionend.aqs', update);
            clear.on('click.aqs', () => { input.val(''); update(); input[0].focus({ preventScroll: true }); });
            return bar;
        }

        function renderQuickFilters(panel) {
            let filters = panel.children('.aqs-qp-filters');
            if (!filters.length) {
                filters = $('<div class="aqs-qp-filters" role="group" aria-label="站点范围"></div>').insertAfter(panel.children('.aqs-quick-head'));
                for (const [value, label] of [['all', '全部'], ['recent', '最近'], ['favorites', '收藏']]) {
                    $('<button type="button" class="aqs-btn aqs-qp-filter"></button>')
                        .attr('data-filter', value).text(label)
                        .on('click', () => {
                            settings.quickFilter = value;
                            save();
                            renderAll();
                            layoutQuickPanel(document.getElementById('aqs_wand_btn'));
                        }).appendTo(filters);
                }
                if (panel.is('#aqs_api_embed')) $('<span id="aqs_api_embed_count" class="aqs-qp-count"></span>').appendTo(filters);
                $('<button type="button" class="aqs-btn aqs-cols-toggle"></button>')
                    .on('click', () => {
                        settings.quickModelCols = settings.quickModelCols === 1 ? 2 : 1;
                        save();
                        $('.aqs-qp-model-list').attr('data-cols', settings.quickModelCols);
                        syncColumnToggle();
                        layoutQuickPanel(document.getElementById('aqs_wand_btn'));
                    }).appendTo(filters);
            }
            filters.find('.aqs-qp-filter').each(function () {
                const active = this.dataset.filter === settings.quickFilter;
                $(this).toggleClass('aqs-filter-active', active).attr('aria-pressed', String(active));
            });
            filters.find('.aqs-qp-filter[data-filter="all"]').text('全部 (' + settings.profiles.length + ')');
            const previous = previousProfile();
            syncColumnToggle();
            panel.find('.aqs-previous').prop('disabled', !previous)
                .attr('title', previous ? '返回「' + previous.name + '」' : '切换站点后可返回上次使用的站点');
        }

        function syncColumnToggle() {
            const single = settings.quickModelCols === 1;
            const label = single ? '切换到双列' : '切换到单列';
            $('.aqs-cols-toggle')
                .attr({ 'aria-label': label, title: label, 'aria-pressed': String(single) })
                .html(single ? ICON_SVG.cols2 : ICON_SVG.cols1);
        }

        function addQuickSearch(header, surface) {
            const bar = addSearch(header, surface);
            const locate = $('<button type="button" class="aqs-btn aqs-qp-locate" aria-label="定位当前站点" title="定位当前站点"><i class="fa-solid fa-location-crosshairs" aria-hidden="true"></i></button>');
            if (surface === 'embed') locate.attr('id', 'aqs_api_embed_locate');
            locate.on('click', () => locateCurrent(surface)).appendTo(bar);
            $('<button type="button" class="aqs-btn aqs-previous" aria-label="返回上次站点" title="返回上次站点"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i><span class="aqs-previous-label">上次</span></button>')
                .on('click', () => { const previous = previousProfile(); if (previous) void applyProfile(previous); }).appendTo(bar);
            return bar;
        }

        function renderQuickPanel() {
            const panel = $('#aqs_quick_panel');
            if (!panel.length) return;
            if (!panel.children('.aqs-quick-head').length) {
                const header = $('<div class="aqs-quick-head"></div>').appendTo(panel);
                const bar = addQuickSearch(header, 'quick');
                $('<button type="button" id="aqs_quick_close" class="aqs-qp-close" aria-label="关闭快切"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>')
                    .on('click', closeQuickPanel).appendTo(bar);
                panel.append('<div class="aqs-quick-results"></div>');
            }
            renderQuickFilters(panel);
            panel.find('.aqs-search-input').each(function () { if (this !== document.activeElement) this.value = searchQuery; });
            panel.find('.aqs-search-clear').toggle(Boolean(searchQuery));
            panel.find('.aqs-qp-locate').prop('disabled', !currentProfile());
            buildProfileItems(panel.children('.aqs-quick-results'), 'quick');
        }

        function renderApiEmbed() {
            const body = $('#aqs_api_embed_body');
            if (!body.length) return;
            renderQuickFilters(body.parent());
            buildProfileItems(body, 'embed');
            const total = settings.profiles.length;
            const shown = profileFilterList().filter(matchSearch).length;
            const cur = currentProfile();
            $('#aqs_api_embed_title .aqs-embed-title-cur').text(cur ? ' · ' + cur.name : '');
            $('#aqs_api_embed_locate').prop('disabled', !cur);
            $('#aqs_api_embed_count').text(searchQuery || settings.quickFilter !== 'all' ? shown + '/' + total + ' 站' : total ? total + ' 站' : '空');
        }

        function locateCurrent(surface) {
            const profile = currentProfile();
            if (!profile) return;
            if (!matchSearch(profile)) {
                searchQuery = '';
                $('.aqs-search-input').val('');
                $('.aqs-search-clear').hide();
            }
            if (!profileFilterList().includes(profile)) {
                settings.quickFilter = 'all';
                save();
            }
            foldedQuickGroups.delete(quickGroupKey(profile));
            if (surface === 'embed') setEmbedCollapsed(false);
            renderAll();
            if (surface === 'quick') layoutQuickPanel(document.getElementById('aqs_wand_btn'));
            const results = document.querySelector(surface === 'quick' ? '#aqs_quick_panel .aqs-quick-results' : '#aqs_api_embed_body');
            const row = [...results.children].find(el => el.dataset.profileId === profile.id);
            if (!row) return;
            const viewport = results.getBoundingClientRect();
            const target = row.getBoundingClientRect();
            if (target.top < viewport.top) results.scrollTop += target.top - viewport.top;
            else if (target.bottom > viewport.bottom) results.scrollTop += target.bottom - viewport.bottom;
        }

        function setEmbedCollapsed(collapsed) {
            $('#aqs_api_embed').toggleClass('aqs-collapsed', collapsed);
            $('#aqs_api_embed_toggle').attr('aria-expanded', String(!collapsed)).find('i')
                .toggleClass('fa-chevron-up', !collapsed).toggleClass('fa-chevron-down', collapsed);
            if (settings.embedCollapsed !== collapsed) {
                settings.embedCollapsed = collapsed;
                save();
            }
        }

        let settingsResizeObserver = null;
        let observedSettingsHost = null;
        let observedSettingsContent = null;
        let lastSettingsFillKey = '';

        function findSettingsHost(root) {
            for (let el = root.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
                if (el.clientHeight >= 200 && /^(auto|scroll|hidden)$/.test(getComputedStyle(el).overflowY)) {
                    return el;
                }
            }
            return null;
        }

        function syncSettingsFill() {
            const root = settingsPanel?.[0];
            if (!root || !root.isConnected) return;
            const content = root.querySelector(':scope > .inline-drawer > .inline-drawer-content');
            const host = findSettingsHost(root);
            if (window.ResizeObserver && content) {
                if (!settingsResizeObserver) {
                    let raf = 0;
                    settingsResizeObserver = new ResizeObserver(() => {
                        if (raf) return;
                        raf = requestAnimationFrame(() => {
                            raf = 0;
                            const liveRoot = settingsPanel?.[0];
                            const liveContent = liveRoot?.querySelector(':scope > .inline-drawer > .inline-drawer-content');
                            if (!liveRoot || !liveRoot.isConnected || !liveContent) return;
                            const liveHost = findSettingsHost(liveRoot);
                            const key = `${liveHost?.clientHeight || 0}|${liveHost?.clientWidth || 0}|${liveContent.offsetWidth > 0 ? 1 : 0}|${liveRoot.offsetWidth}|${liveRoot.parentElement?.children.length || 0}`;
                            if (key === lastSettingsFillKey) return;
                            syncSettingsFill();
                        });
                    });
                }
                if (content !== observedSettingsContent) {
                    if (observedSettingsContent) settingsResizeObserver.unobserve(observedSettingsContent);
                    observedSettingsContent = content;
                    settingsResizeObserver.observe(content);
                }
                if (host !== observedSettingsHost) {
                    if (observedSettingsHost) settingsResizeObserver.unobserve(observedSettingsHost);
                    observedSettingsHost = host;
                    if (host) settingsResizeObserver.observe(host);
                }
            }
            lastSettingsFillKey = `${host?.clientHeight || 0}|${host?.clientWidth || 0}|${content && content.offsetWidth > 0 ? 1 : 0}|${root.offsetWidth}|${root.parentElement?.children.length || 0}`;
            if (!content || getComputedStyle(content).display === 'none' || !host) {
                root.style.removeProperty('--aqs-settings-min-h');
                return;
            }
            const hasOtherVisible = [...root.parentElement.querySelectorAll('.inline-drawer, .extension_container')].some(el => {
                if (el === root || root.contains(el) || el.contains(root)) return false;
                const rect = el.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0;
            });
            if (hasOtherVisible) {
                root.style.removeProperty('--aqs-settings-min-h');
                return;
            }
            root.style.removeProperty('--aqs-settings-min-h');
            const naturalHeight = root.offsetHeight;
            const hostRect = host.getBoundingClientRect();
            const rootRect = root.getBoundingClientRect();
            const hostStyle = getComputedStyle(host);
            const rootStyle = getComputedStyle(root);
            const topOffset = (rootRect.top - hostRect.top) + host.scrollTop;
            const bottomSpace = (parseFloat(hostStyle.paddingBottom) || 0) + (parseFloat(rootStyle.marginBottom) || 0);
            const fill = Math.floor(host.clientHeight - topOffset - bottomSpace);
            if (fill > naturalHeight + 1) {
                root.style.setProperty('--aqs-settings-min-h', fill + 'px');
            }
        }

        function sizeDrawerSurfaces() {
            syncSettingsFill();
            const { vh } = viewportSize();
            const surface = document.querySelector('#aqs_api_embed');
            if (!surface) return;
            let available = vh * 0.60;
            for (let host = surface.parentElement; host && host !== document.body; host = host.parentElement) {
                if (host.clientHeight && /^(auto|scroll|hidden)$/.test(getComputedStyle(host).overflowY)) {
                    available = Math.min(available, host.clientHeight);
                }
            }
            surface.style.setProperty('--aqs-available-height', Math.max(100, available) + 'px');
        }

        function ensureApiEmbed() {
            const host = $('#rm_api_block');
            if (!host.length) return false;
            if (host.children('#aqs_api_embed').length) return true;
            const box = $(`
                <div id="aqs_api_embed" class="aqs-api-embed">
                    <div class="aqs-quick-head aqs-api-embed-head"></div>
                    <div id="aqs_api_embed_body" class="aqs-api-embed-body"></div>
                </div>
            `);
            applyTheme(box);
            const title = host.children('h3').first();
            if (title.length) title.after(box);
            else host.prepend(box);
            const bar = addQuickSearch(box.children('.aqs-quick-head'), 'embed');
            $('<span id="aqs_api_embed_title" class="aqs-embed-title"><i class="fa-solid fa-shuffle aqs-grad-icon" aria-hidden="true"></i><span class="aqs-embed-title-main">API 快切</span><span class="aqs-embed-title-cur"></span></span>').prependTo(bar);
            $('<button type="button" id="aqs_api_embed_toggle" class="aqs-btn" aria-label="展开或收起快切" aria-expanded="true"><i class="fa-solid fa-chevron-up" aria-hidden="true"></i></button>').appendTo(bar);
            box.find('#aqs_api_embed_toggle').on('click', () => setEmbedCollapsed(!box.hasClass('aqs-collapsed')));
            if (settings.embedCollapsed) setEmbedCollapsed(true);
            sizeDrawerSurfaces();
            renderApiEmbed();
            return true;
        }

        const wandMenuSelector = '#extensionsMenu, #extensions_menu, .extensions_menu, #rm_button_panel_extensions_menu';
        let wandButton;

        function injectWand() {
            const host = wandButton?.parentElement;
            const canonical = document.getElementById('extensionsMenu');
            // A second matching menu can appear during layout changes. Keep the live host unless
            // it was provisional and TT's real menu has finished mounting.
            if (host?.isConnected && host.matches(wandMenuSelector) && (!canonical || host.id === 'extensionsMenu')) return true;
            const menu = canonical || document.querySelector(wandMenuSelector);
            if (!menu) return false;
            if (wandButton) {
                menu.append(wandButton);
                return true;
            }

            // 与角色卡/世界书插件同一结构：list-group-item + i + span，避免被容器裁切成 ...
            const btn = $(
                '<div id="aqs_wand_btn" class="list-group-item flex-container flexGap5 interactable" tabindex="0" role="button" title="API 快切">' +
                '<i class="fa-solid fa-shuffle extensionsMenuExtensionButton"></i>' +
                '<span class="aqs-wand-label">API 快切</span></div>'
            );
            const toggleFromBtn = function (el) {
                const panel = $('#aqs_quick_panel');
                if (panel.is(':visible')) {
                    closeQuickPanel();
                    return;
                }
                openQuickPanel(el);
            };
            btn.on('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                toggleFromBtn(this);
            });
            btn.on('keydown', function (e) {
                if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
                e.preventDefault();
                e.stopPropagation();
                toggleFromBtn(this);
            });

            // 与其他扩展一致：直接 append 到 #extensionsMenu
            wandButton = btn[0];
            menu.append(wandButton);
            return true;
        }

        let qpChromeBound = false;
        function bindQuickPanelChrome() {
            if (qpChromeBound) return;
            qpChromeBound = true;
            // pointerdown 比 mousedown/touchstart 更稳；点面板外才关快切（魔法棒是否关由酒馆自己判定）
            $(document).off('pointerdown.aqs_qp touchstart.aqs_qp keydown.aqs_qp');
            $(document).on('pointerdown.aqs_qp touchstart.aqs_qp', (e) => {
                // touchstart 兜底老 WebView；pointer 事件下 touchstart 可能连发
                if (e.type === 'touchstart' && window.PointerEvent) return;
                const $t = $(e.target);
                // 模型选择弹窗 / 设置区交互时不要误关快切
                if ($t.closest('#aqs_quick_panel, #aqs_wand_btn, #aqs_model_modal, .aqs-card-popover, .aqs-settings').length) return;
                closeQuickPanel();
            });
            $(document).on('keydown.aqs_qp', (e) => {
                if (e.key !== 'Escape') return;
                if ($('#aqs_model_modal').length) return;
                if ($('#aqs_quick_panel').is(':visible')) closeQuickPanel();
            });
            // 视口变化时若面板开着，重算位置（旋转平板最容易歪）
            const onVp = () => {
                sizeDrawerSurfaces();
                const panel = $('#aqs_quick_panel');
                if (!panel.is(':visible')) return;
                const anchor = document.getElementById('aqs_wand_btn');
                layoutQuickPanel(anchor);
            };
            window.addEventListener('resize', onVp);
            window.addEventListener('orientationchange', onVp);
            if (window.visualViewport) {
                window.visualViewport.addEventListener('resize', onVp);
                window.visualViewport.addEventListener('scroll', onVp);
            }
        }

        function ensureFloatingPanel() {
            let $panel = $('#aqs_quick_panel');
            if ($panel.length) {
                if ($panel[0].parentElement !== document.documentElement) {
                    document.documentElement.appendChild($panel[0]);
                }
                bindQuickPanelChrome();
                return;
            }
            // 挂到 <html>，与模型弹窗一致，避免被 #extensionsMenu 的 stacking / overflow 裁切遮挡
            $panel = $('<div id="aqs_quick_panel" style="display:none;" role="dialog" aria-label="API 快切"></div>');
            applyTheme($panel);
            $(document.documentElement).append($panel);
            // 面板不在魔法棒菜单 DOM 内；若不拦截冒泡，酒馆会当成「点菜单外」把整菜单关掉
            // X / 列表点击只应关快切或切站，不能连带关魔法棒
            $panel.on('pointerdown pointerup mousedown mouseup click touchstart touchend wheel', (e) => {
                e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            });
            bindQuickPanelChrome();
        }

        function profileNameFromUrl(url) {
            try {
                const u = new URL(url);
                return u.hostname.replace(/^www\./i, '') || '自定义接口';
            } catch {
                return '自定义接口';
            }
        }

        function uniqueProfileName(base) {
            const clean = String(base || '').trim() || '自定义接口';
            const used = new Set(settings.profiles.map((p) => p.name));
            if (!used.has(clean)) return clean;
            for (let i = 2; i < 1000; i++) {
                const name = clean + ' ' + i;
                if (!used.has(name)) return name;
            }
            return clean + ' ' + Date.now().toString(36);
        }

        function captureNativeApiSnapshot() {
            const source = currentSource();
            if (source === 'vertexai') {
                return {
                    source: 'vertexai',
                    authMode: currentVertexAuthMode(),
                    region: currentVertexRegion(),
                    model: currentModel(),
                };
            }
            if (source !== 'custom') return null;
            const url = currentUrl();
            if (!validApiUrl(url)) return null;
            return { source: 'custom', url, key: String($('#api_key_custom').val() || '').trim(), model: currentModel(), apiFormat: currentFormat() };
        }

        function describeNativeSync(message) {
            $('#aqs_sync_feedback').text(message);
        }

        let syncSerial = 0;
        let syncAbort;
        function invalidateNativeSync() {
            syncSerial++;
            syncAbort?.abort();
        }

        const matchesNativeSnapshot = (snap) => currentUrl() === snap.url && currentFormat() === formatInfo(snap.apiFormat).value;

        async function syncNativeProfile(snap, serial, { bindId, binding, preferActiveSecret = false } = {}) {
            const current = () => syncSerial === serial && !applyBusy && (binding || (!bindingBusy && settings.autoSyncNative)) && matchesNativeSnapshot(snap);
            if (!current()) return;
            const matches = settings.profiles.filter(p => normalizeApiBaseUrl(p.url) === snap.url && formatInfo(p.apiFormat).value === formatInfo(snap.apiFormat).value);
            const exact = matches.find(p => (snap.key && p.key === snap.key) || (bindId && p.nativeKeyId === bindId));
            const hit = binding ? settings.profiles.find(p => p.id === binding.profileId) : exact || (matches.length === 1 ? matches[0] : null);
            if (!binding && !hit && matches.length > 1) {
                describeNativeSync('同一地址有多个站点，请先在列表中打开要绑定的那一个。');
                return;
            }
            let entries;
            if (TT && !binding && (!snap.key || preferActiveSecret)) {
                try { entries = await readCustomSecrets(); } catch { /* unknown: do not guess */ }
            }
            if (!current()) return;
            const activeNative = entries?.find(item => item.active && item.id && !isPluginSecret(item));
            const retainedId = hit?.nativeKeyId && (entries === undefined || entries.some(item => item.id === hit.nativeKeyId))
                ? hit.nativeKeyId : '';
            const lostBinding = Boolean(hit?.nativeKeyId && !retainedId);
            const nativeKeyId = bindId || ((preferActiveSecret || !snap.key) ? activeNative?.id || retainedId : '') || '';
            const key = nativeKeyId || bindId ? '' : snap.key || hit?.key || '';
            const needsKey = !key && !nativeKeyId && (hit?.needsKey || lostBinding || !entries || entries.some(item => item.active));
            const draft = binding?.draft;
            const profile = hit || { id: uid(), name: draft?.name || uniqueProfileName(profileNameFromUrl(snap.url)), group: '', model: '', models: [] };
            const credentials = { ...(draft || {}), url: snap.url, key, nativeKeyId, apiFormat: formatInfo(snap.apiFormat).value };
            if (hit && !sameConnection(profile, credentials)) invalidateProfileCheck(profile);
            Object.assign(profile, credentials, { needsKey: Boolean(needsKey) });
            if (!hit) settings.profiles.push(profile);
            activeProfileId = profile.id;
            rememberRecent(profile);
            renderAll();
            if (draft && !formComposing) startEdit(profile);
            else if (draft) {
                const revision = formRevision;
                $('#aqs_form_shell').one('compositionend.aqsBinding', () => {
                    // Let the composition's final input event apply before considering the binding snapshot.
                    setTimeout(() => {
                        if (revision === formRevision && settings.profiles.includes(profile)) startEdit(profile);
                    }, 0);
                });
            }
            // A form saves the user's model choices as entered. Only infer a model for native sync.
            let suffix = draft ? '' : snap.model ? '未验证模型，未自动添加。' : '未选择模型。';
            if (!draft && snap.model && !needsKey) {
                const controller = syncAbort = new AbortController();
                describeNativeSync('已保存配置，正在核对本站模型…');
                try {
                    const available = await fetchModelList(snap.url, key, controller.signal, { nativeKeyId, exact: true, apiFormat: snap.apiFormat });
                    if (!current() || !settings.profiles.includes(profile) || !sameConnection(profile, credentials)) return;
                    if (currentModel() !== snap.model) suffix = '核对期间模型已更换，未保存旧模型。';
                    else if (available.includes(snap.model)) {
                        const models = splitModelValues(profileModels(profile), [snap.model]);
                        profile.model = models[0] || '';
                        profile.models = models;
                        save();
                        renderAll();
                        suffix = '模型已核对。';
                    } else suffix = '本站没有所填模型，未自动添加。';
                } catch {
                    if (!current()) return;
                    suffix = '未能核对本站模型；可在站点卡片手动获取或填写。';
                }
            }
            const credential = key || nativeKeyId ? '密钥已关联。' : needsKey ? '请绑定原生密钥或在快切中补填。' : '';
            const message = '已同步「' + profile.name + '」。' + credential + suffix;
            describeNativeSync(message);
            toastr.info(message, 'API 快切');
        }

        let bindingTarget;
        let bindingRevision = 0;
        let formRevision = 0;
        let bindingBusy = false;

        function matchesBindingDraft(binding) {
            const current = captureNativeBindingDraft(binding.snap);
            return binding.formRevision === formRevision && !current.error
                && !String($('#api_key_custom').val() || '').trim()
                && binding.profileId === current.profileId
                && JSON.stringify(binding.draft) === JSON.stringify(current.draft);
        }

        function closeNativeKeyPicker() {
            bindingRevision++;
            bindingTarget = undefined;
            $('#aqs_native_key_picker').prop('hidden', true);
            $('#aqs_native_key_select').empty();
        }

        async function showNativeKeyPicker() {
            if (!TT || applyBusy || bindingBusy) return;
            closeNativeKeyPicker();
            const revision = bindingRevision;
            const snap = captureNativeApiSnapshot();
            if (!snap || snap.source !== 'custom') { describeNativeSync('请先在插头面板设置一个自定义 API 地址。'); return; }
            const draftTarget = captureNativeBindingDraft(snap);
            if (draftTarget.error) { describeNativeSync(draftTarget.error); return; }
            const binding = { snap, ...draftTarget, formRevision };
            if (snap.key) { describeNativeSync('原生面板还有未保存的 Key，请先点「连接」保存。'); return; }
            let entries;
            try { entries = await readCustomSecrets(); }
            catch {
                if (revision === bindingRevision) describeNativeSync('未能读取 TT 密钥列表，请稍后重试。');
                return;
            }
            if (revision !== bindingRevision || applyBusy || !matchesNativeSnapshot(snap)) return;
            // The short-lived API 快切 slot gets deleted on subsequent switches. Never bind to it.
            const options = entries.filter(entry => typeof entry?.id === 'string' && entry.id && !isPluginSecret(entry));
            if (!options.length) {
                describeNativeSync(currentProfile()?.key ? '本站已保存快切密钥，切回时会自动使用，无需绑定。'
                    : '没有可绑定的 TT 原生密钥。请在原生面板保存本站的密钥，或在站点卡片中填写。');
                return;
            }
            if (!matchesBindingDraft(binding)) {
                describeNativeSync('表单已变化，请重新打开绑定。');
                return;
            }
            bindingTarget = binding;
            const select = $('#aqs_native_key_select').prop('disabled', false);
            select.append($('<option>').val('').text('选择这个站点的密钥…'));
            for (const [index, entry] of options.entries()) {
                const label = String(entry.label || '').trim() || '密钥 ' + (index + 1);
                select.append($('<option>').val(entry.id).text(label + (entry.active ? '（当前启用）' : '')));
            }
            $('#aqs_native_key_target').text(snap.url);
            $('#aqs_native_key_apply').prop('disabled', true);
            $('#aqs_native_key_picker').prop('hidden', false);
            const targetName = binding.draft?.name || settings.profiles.find(p => p.id === binding.profileId)?.name;
            describeNativeSync(targetName ? '将绑定到「' + targetName + '」，请核对地址和密钥。' : '请核对地址，并选择属于该站点的密钥。');
        }

        async function applyNativeKeyBinding() {
            const binding = bindingTarget;
            const snap = binding?.snap;
            const id = $('#aqs_native_key_select').val();
            if (!snap || !id || applyBusy || bindingBusy) return;
            const revision = bindingRevision;
            $('#aqs_native_key_apply, #aqs_native_key_select').prop('disabled', true);
            bindingBusy = true;
            try {
                const entry = (await readCustomSecrets()).find(item => item.id === id && !isPluginSecret(item));
                if (revision !== bindingRevision) return;
                if (!matchesNativeSnapshot(snap) || !entry) {
                    closeNativeKeyPicker();
                    describeNativeSync('连接地址或密钥已变化，请重新打开绑定。');
                    return;
                }
                if (!matchesBindingDraft(binding)) {
                    closeNativeKeyPicker();
                    describeNativeSync('表单已变化，请重新打开绑定。');
                    return;
                }
                await activateNativeSecret(id);
                if (revision !== bindingRevision || !matchesNativeSnapshot(snap) || !matchesBindingDraft(binding)) {
                    closeNativeKeyPicker();
                    describeNativeSync('密钥已激活，站点未绑定。请核对连接和表单后重新绑定。');
                    return;
                }
                closeNativeKeyPicker();
                invalidateNativeSync();
                // The explicit binding is saved synchronously before any optional model lookup.
                const serial = syncSerial;
                void syncNativeProfile(snap, serial, { bindId: id, binding }).catch(() => {
                    if (serial === syncSerial) describeNativeSync('密钥已激活，未能同步站点，请重新绑定。');
                });
            } catch (error) {
                if (revision === bindingRevision) {
                    $('#aqs_native_key_apply, #aqs_native_key_select').prop('disabled', false);
                    describeNativeSync('绑定失败：' + String(error?.message || error));
                }
            } finally {
                bindingBusy = false;
            }
        }

        function bindNativeSync() {
            const eventTypes = ctx.eventTypes || {};
            const observesWrites = Boolean(eventTypes.SECRET_WRITTEN && ctx.eventSource?.on);
            let pending = null;
            let expiry;
            const clear = () => { clearTimeout(expiry); pending = null; };
            const run = (snap, serial, options) => syncNativeProfile(snap, serial, options).catch(() => describeNativeSync('未能同步这次连接，请重试。'));
            const syncActiveNativeSecret = async (key) => {
                if (key !== SECRET_KEY_CUSTOM || suppressNativeRotationSync || !settings.autoSyncNative || applyBusy || bindingBusy) return;
                clear();
                invalidateNativeSync();
                const serial = syncSerial;
                queueMicrotask(async () => {
                    const snap = captureNativeApiSnapshot();
                    if (!snap || !snap.url || serial !== syncSerial || applyBusy) return;
                    try {
                        const entries = await readCustomSecrets();
                        if (serial !== syncSerial || applyBusy || !matchesNativeSnapshot(snap)) return;
                        const active = entries.find(entry => entry.active && entry.id && !isPluginSecret(entry));
                        if (active) await run(snap, serial, { bindId: active.id });
                    } catch { describeNativeSync('读取 TT 当前密钥失败，未同步站点；可重新选择密钥。'); }
                });
            };
            if (observesWrites) ctx.eventSource.on(eventTypes.SECRET_WRITTEN, (key) => {
                if (key !== SECRET_KEY_CUSTOM) return;
                if (pending) {
                    const { snap, serial } = pending;
                    clear();
                    void run(snap, serial, { preferActiveSecret: true });
                } else void syncActiveNativeSecret(key);
            });
            ctx.eventSource?.on?.(eventTypes.SECRET_ROTATED || 'secret_rotated', syncActiveNativeSecret);
            ctx.eventSource?.on?.(eventTypes.SECRET_DELETED || 'secret_deleted', async (key) => {
                if (key !== SECRET_KEY_CUSTOM || !settings.autoSyncNative || applyBusy) return;
                try {
                    const entries = await readCustomSecrets();
                    const available = new Set(entries.map(entry => entry.id).filter(Boolean));
                    let changed = false;
                    for (const profile of settings.profiles) {
                        if (profile.nativeKeyId && !available.has(profile.nativeKeyId)) {
                            profile.nativeKeyId = '';
                            profile.needsKey = true;
                            changed = true;
                        }
                    }
                    if (changed) { save(); renderAll(); }
                } catch { describeNativeSync('未能确认删除的密钥状态，请检查站点绑定。'); }
            });
            document.addEventListener('click', (event) => {
                if (!event.target.closest?.('#api_button_openai') || applyBusy || bindingBusy || !settings.autoSyncNative) return;
                const snap = captureNativeApiSnapshot();
                clear();
                invalidateNativeSync();
                const serial = syncSerial;
                if (!snap || snap.source !== 'custom') return;
                if (snap.key && observesWrites) {
                    pending = { snap, serial };
                    describeNativeSync('等待酒馆保存新密钥…');
                    expiry = setTimeout(() => {
                        clear();
                        if (serial === syncSerial) describeNativeSync('未收到密钥保存确认。若密钥已存在，请使用「绑定 TT 已保存密钥」。');
                    }, 10000);
                } else queueMicrotask(() => run(snap, serial));
            }, true);
            const invalidate = () => { clear(); invalidateNativeSync(); closeNativeKeyPicker(); };
            ctx.eventSource?.on?.(eventTypes.CHATCOMPLETION_SOURCE_CHANGED || 'chatcompletion_source_changed', invalidate);
            $(document).on('input.aqsSync', '#custom_api_url_text', invalidate);
            $(document).on('change.aqsSync', '#chat_completion_source', invalidate);
            $(document).on('input.aqsSync', '#api_key_custom', function () { if (this.value) invalidate(); });
        }

        function watchUiHosts() {
            ensureFloatingPanel();
            ensureApiEmbed();
            injectWand();

            // 手机 ST 上魔法棒菜单 / API 抽屉可能晚于扩展脚本出现
            let tries = 0;
            const timer = setInterval(() => {
                tries++;
                ensureFloatingPanel();
                const okWand = injectWand();
                const okEmbed = ensureApiEmbed();
                if ((okWand && okEmbed) || tries > 60) clearInterval(timer);
            }, 500);

            // 菜单/抽屉被 ST 重建后要把入口挂回去；节流，长期轻量观察
            if (window.MutationObserver && !window.__aqsHostMo) {
                let moTimer = null;
                const mo = new MutationObserver(() => {
                    if (moTimer) return;
                    moTimer = setTimeout(() => {
                        moTimer = null;
                        ensureFloatingPanel();
                        ensureSettings();
                        injectWand();
                        ensureApiEmbed();
                    }, 180);
                });
                mo.observe(document.body, { childList: true, subtree: true });
                window.__aqsHostMo = mo;
            }

            // 打开 API 抽屉时强制刷新嵌入列表
            $(document).off('click.aqs_api_drawer').on('click.aqs_api_drawer', '#API-status-top, #sys-settings-button .drawer-toggle', () => {
                setTimeout(() => {
                    ensureApiEmbed();
                    sizeDrawerSurfaces();
                    renderApiEmbed();
                }, 50);
            });
        }

        /* 重写 renderAll：同步刷新快捷面板 + 插头嵌入 */
        function renderAll() {
            renderList();
            if ($('#aqs_quick_panel').is(':visible')) renderQuickPanel();
            renderApiEmbed();
        }

        /* ---------------- 设置面板 HTML ---------------- */
        const html = `
            <div id="aqs_settings" class="extension_container aqs-settings">
              <div class="inline-drawer">
                <div class="inline-drawer-toggle inline-drawer-header">
                  <b><i class="fa-solid fa-shuffle aqs-grad-icon"></i>&nbsp;API 快切</b>
                  <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
                </div>
                <div class="inline-drawer-content">
                  <div class="aqs-settings-layout">
                  <div class="aqs-settings-head"><div class="aqs-sys-bar">
                    <span class="aqs-sys-ver">v${VERSION}</span>
                    <span class="aqs-sys-spacer"></span>
                    <button id="aqs_theme_toggle" class="aqs-btn" type="button"><i class="fa-solid" aria-hidden="true"></i></button>
                    <div id="aqs_update_btn" class="aqs-btn" role="button" tabindex="0" title="检查 / 安装更新">
                      <i class="fa-solid fa-satellite-dish"></i> 检查更新
                    </div>
                  </div>
                  <div class="aqs-settings-toolbar"><button type="button" id="aqs_add_btn" class="aqs-btn aqs-btn-primary">+ 新增</button></div>
                  </div>
                  <div class="aqs-settings-scroll">
                  <div id="aqs_create_slot">
                  <section id="aqs_form_shell" class="aqs-form-card" aria-labelledby="aqs_form_title" hidden>
                    <div class="aqs-form-header">
                      <h4 class="aqs-form-title" id="aqs_form_title">新增站点</h4>
                      <button type="button" id="aqs_fill_current" class="aqs-btn">用当前连接填入</button>
                    </div>
                    <div class="aqs-form-grid">
                      <label class="aqs-field aqs-field-wide"><span>API 来源 / Source</span><select id="aqs_source" class="text_pole"><option value="custom">Custom (OpenAI-compatible)</option><option value="vertexai">Google Vertex AI</option></select></label>
                      <label id="aqs_url_field" class="aqs-field aqs-field-wide"><span>API 地址</span><input id="aqs_url" class="text_pole" type="text" inputmode="url" placeholder="https://example.com/v1" autocomplete="off" spellcheck="false" required></label>
                      <label id="aqs_api_format_field" class="aqs-field"><span>接口格式</span><select id="aqs_api_format" class="text_pole">${CUSTOM_FORMATS.map((item) => `<option value="${item.value}">${item.label}</option>`).join('')}</select></label>
                      <label id="aqs_vertexai_auth_field" class="aqs-field" style="display:none;"><span>认证模式 / Auth Mode</span><select id="aqs_vertexai_auth_mode" class="text_pole"><option value="full">Full Version (Service Account, 使用酒馆已有 JSON)</option><option value="express">Express Mode (API Key)</option></select></label>
                      <label id="aqs_vertexai_region_field" class="aqs-field" style="display:none;"><span>区域 Region <small>可选</small></span><input id="aqs_vertexai_region" class="text_pole" type="text" list="aqs_vertexai_region_list" placeholder="例如 global 或 us-central1，留空保持当前" autocomplete="off" spellcheck="false"><datalist id="aqs_vertexai_region_list"><option value="global"></option><option value="us-central1"></option><option value="us-east5"></option><option value="europe-west1"></option><option value="asia-southeast1"></option></datalist></label>
                      <label class="aqs-field"><span>站点名称 <small>可选</small></span><input id="aqs_name" class="text_pole" type="text" placeholder="留空则用域名" autocomplete="off"></label>
                      <div id="aqs_key_field" class="aqs-field"><label for="aqs_key">API Key <small>按站点要求填写</small></label>
                        <div class="aqs-input-action"><input id="aqs_key" class="text_pole" type="password" placeholder="输入站点密钥" autocomplete="off" data-tt-sensitive><button type="button" id="aqs_key_toggle" class="aqs-btn" aria-label="显示或隐藏 API Key" aria-pressed="false">显示</button></div>
                      </div>
                      <div id="aqs_vertexai_sa_hint" class="aqs-field aqs-field-wide aqs-sa-hint" style="display:none;">
                        <span class="aqs-note">将直接复用酒馆中已上传/保存的 Service Account JSON 凭证（不会读取、修改或覆盖）。</span>
                      </div>
                      <div class="aqs-field aqs-field-wide">
                        <div class="aqs-field-header"><label for="aqs_model">模型 ID <small>首个为默认</small></label><button type="button" id="aqs_fetch_models" class="aqs-btn"><i class="fa-solid fa-list" aria-hidden="true"></i> 获取模型</button></div>
                        <textarea id="aqs_model" class="text_pole" rows="2" placeholder="可填写多个，用换行或逗号分隔" autocomplete="off" spellcheck="false"></textarea>
                      </div>
                    </div>
                    <div class="aqs-field-label">分组 · 可选</div>
                    <div id="aqs_group_picker"></div>
                    <input id="aqs_group" class="text_pole" type="text" aria-label="新分组名称" placeholder="输入新分组名" autocomplete="off" style="display:none;">
                    <p id="aqs_form_hint" class="aqs-note" role="status"></p>
                    <div class="aqs-form-btns">
                      <button type="button" id="aqs_save" class="aqs-btn aqs-btn-primary"><i class="fa-solid fa-plus" aria-hidden="true"></i> 保存站点</button>
                      <button type="button" id="aqs_save_use" class="aqs-btn">保存并切换</button>
                      <button type="button" id="aqs_cancel_edit" class="aqs-btn" style="display:none;">取消</button>
                    </div>
                  </section>
                  </div>
                  <div id="aqs_profile_list"></div>
                  <footer class="aqs-settings-foot">
                  <label class="aqs-check-row">
                    <input id="aqs_auto_sync_native" type="checkbox">
                    <span>点酒馆的「连接」时自动同步自定义站点</span>
                  </label>
                  <button type="button" id="aqs_bind_native_key" class="aqs-btn" hidden>绑定 TT 已保存密钥</button>
                  <div id="aqs_native_key_picker" hidden>
                    <span class="aqs-note" id="aqs_native_key_target"></span>
                    <label for="aqs_native_key_select">选择上方地址对应的 TT 密钥</label>
                    <select id="aqs_native_key_select" class="text_pole"></select>
                    <div class="aqs-form-btns">
                      <button type="button" id="aqs_native_key_apply" class="aqs-btn aqs-btn-primary" disabled>确认绑定</button>
                      <button type="button" id="aqs_native_key_cancel" class="aqs-btn">取消</button>
                    </div>
                  </div>
                  <span id="aqs_sync_feedback" class="aqs-note" role="status"></span>
                  <div class="aqs-io-btns">
                    <button type="button" id="aqs_export" class="aqs-btn">导出配置</button>
                    <button type="button" id="aqs_export_full" class="aqs-btn" title="包含明文 API Key">完整备份</button>
                    <button type="button" id="aqs_import" class="aqs-btn">导入</button>
                    <input id="aqs_import_file" type="file" accept="application/json,.json" style="display:none;">
                  </div>
                  </footer>
                  </div>
                  </div>
                </div>
              </div>
            </div>
        `;

        ctx.extensionSettings[MODULE] = settings;
        const $settingsHost = () => ($('#extensions_settings2').length ? $('#extensions_settings2') : $('#extensions_settings'));
        function ensureSettings() {
            const container = $settingsHost();
            if (!container.length) return;
            // TT 可把抽屉暂时停放在离线 DOM 中，复用原表单避免重复 ID 和丢失草稿。
            if (!settingsPanel) {
                settingsPanel = $(html);
                applyTheme(settingsPanel);
                container.prepend(settingsPanel);
                const toolbar = settingsPanel.find('.aqs-settings-toolbar');
                toolbar.prepend(addSearch(toolbar, 'settings'));
                sizeDrawerSurfaces();
                bindSettingsUi();
                renderList();
            } else if (!container[0].contains(settingsPanel[0])) {
                container.prepend(settingsPanel);
                sizeDrawerSurfaces();
                renderList();
            } else {
                syncSettingsFill();
            }
        }
        let settingsPanel;

        function bindSettingsUi() {
            settingsPanel.find('> .inline-drawer > .inline-drawer-toggle').on('click.aqs', () => {
                setTimeout(syncSettingsFill, 50);
                setTimeout(syncSettingsFill, 320);
            });
            $('#aqs_theme_toggle').on('click.aqs', () => {
                settings.theme = settings.theme === 'dark' ? 'light' : 'dark';
                applyTheme();
                save();
            });
            $('#aqs_bind_native_key').prop('hidden', !TT).on('click.aqs', showNativeKeyPicker);
            $('#aqs_native_key_select').on('change.aqs', function () { $('#aqs_native_key_apply').prop('disabled', !this.value); });
            $('#aqs_native_key_apply').on('click.aqs', applyNativeKeyBinding);
            $('#aqs_native_key_cancel').on('click.aqs', () => { closeNativeKeyPicker(); describeNativeSync(''); });
            $('#aqs_save').on('click.aqs', () => onSave(false));
            $('#aqs_save_use').on('click.aqs', () => onSave(true));
            $('#aqs_name, #aqs_url, #aqs_key, #aqs_model, #aqs_group, #aqs_api_format, #aqs_source, #aqs_vertexai_auth_mode, #aqs_vertexai_region').on('input.aqs change.aqs', () => { formRevision++; });
            $('#aqs_source, #aqs_vertexai_auth_mode').on('change.aqs', syncFormVisibility);
            $('#aqs_url, #aqs_key').on('input.aqs', refreshFormKeyState);
            $('#aqs_key_toggle').on('click.aqs', function () {
                const field = $('#aqs_key');
                const visible = field.attr('type') === 'password';
                field.attr('type', visible ? 'text' : 'password');
                $(this).attr('aria-pressed', String(visible)).text(visible ? '隐藏' : '显示');
            });
            $('#aqs_fill_current').on('click.aqs', () => {
                const snap = captureNativeApiSnapshot();
                if (!snap) { $('#aqs_form_hint').text('酒馆当前不是受支持的 Custom 或 Vertex AI 连接，或未填写地址。'); return; }
                if (snap.source === 'vertexai') {
                    formRevision++;
                    $('#aqs_source').val('vertexai');
                    $('#aqs_vertexai_auth_mode').val(snap.authMode);
                    $('#aqs_vertexai_region').val(snap.region || '');
                    syncFormVisibility();
                    if (!$('#aqs_model').val() && snap.model) $('#aqs_model').val(snap.model);
                    $('#aqs_form_hint').text('已填入当前 Vertex AI 认证模式、区域与模型（不读取或导出 Service Account JSON / API Key）。');
                    return;
                }
                const formAddress = formUrl();
                if ($('#aqs_source').val() === 'custom' && formAddress && formAddress !== snap.url) {
                    $('#aqs_form_hint').text('未覆盖不同地址的草稿；请先清空地址再填入。');
                    return;
                }
                formRevision++;
                $('#aqs_source').val('custom');
                $('#aqs_url').val(snap.url);
                $('#aqs_api_format').val(snap.apiFormat);
                syncFormVisibility();
                if (!$('#aqs_model').val() && snap.model) $('#aqs_model').val(snap.model);
                refreshFormKeyState();
                $('#aqs_form_hint').text('已填入当前地址、接口格式和模型，API Key 不会从酒馆密钥库复制。');
            });
            syncFormVisibility();
            $('#aqs_add_btn').on('click.aqs', () => {
                if (formOpen && !editingId) {
                    if (formComposing || !confirmDiscardDraft()) return;
                    resetForm();
                    renderList();
                } else openCreateForm();
            });
            $('#aqs_form_shell').on('compositionstart.aqs', () => { formComposing = true; })
                .on('compositionend.aqs', () => { formComposing = false; });
            $('#aqs_cancel_edit').off('click.aqs').on('click.aqs', () => {
                if (formComposing || !confirmDiscardDraft()) return;
                resetForm();
                renderList();
            });
            $('#aqs_export').off('click.aqs').on('click.aqs', () => exportProfiles());
            $('#aqs_export_full').off('click.aqs').on('click.aqs', () => exportProfiles(true));
            $('#aqs_import').off('click.aqs').on('click.aqs', () => $('#aqs_import_file').trigger('click'));
            $('#aqs_import_file').off('change.aqs').on('change.aqs', function () {
                if (this.files && this.files[0]) importProfiles(this.files[0]);
                this.value = '';
            });
            $('#aqs_fetch_models').off('click.aqs').on('click.aqs', () => {
                const source = normalizeSource($('#aqs_source').val());
                const url = formUrl();
                const key = $('#aqs_key').val();
                const editing = settings.profiles.find(p => p.id === editingId);
                const connection = editing && { ...editing };
                const savedModels = editing && JSON.stringify(profileModels(editing));
                const revision = formRevision;
                const currentModels = splitModelValues($('#aqs_model').val());
                openModelPicker({
                    source, url, key,
                    nativeKeyId: !key && normUrl(editing?.url) === url ? editing?.nativeKeyId : undefined,
                    apiFormat: $('#aqs_api_format').val() || editing?.apiFormat || DEFAULT_CUSTOM_FORMAT,
                    currentModels,
                    defaultModel: currentModels[0],
                    isCurrent: () => formRevision === revision && (!editing || (settings.profiles.includes(editing)
                        && sameConnection(editing, connection) && JSON.stringify(profileModels(editing)) === savedModels)),
                    onConfirm: models => $('#aqs_model').val(models.join('\n')).trigger('input').trigger('change'),
                });
            });
            $('#aqs_auto_sync_native')
                .prop('checked', !!settings.autoSyncNative)
                .off('change.aqs')
                .on('change.aqs', function () {
                    settings.autoSyncNative = !!this.checked;
                    invalidateNativeSync();
                    describeNativeSync(this.checked ? '' : '已关闭自动同步。');
                    save();
                });
            $('#aqs_update_btn').off('click.aqs').on('click.aqs', async () => {
                if (updState === 'updated') {
                    location.reload();
                } else if (updState === 'available') await doUpdate();
                else await checkUpdate(false);
            });
        }
        ensureSettings();

        // 初始化 UI 宿主（魔法棒 / 插头嵌入 / 浮层）
        bindNativeSync();
        watchUiHosts();
        renderList();
        setTimeout(() => checkUpdate(true), 3000);

        console.log('[API快切] v' + VERSION + ' 已加载');
    });
})();
