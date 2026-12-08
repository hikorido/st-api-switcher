const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const initial = [
    { id: 'alpha', name: 'Alpha', url: 'https://alpha.invalid/v1', key: 'fixture-alpha', model: 'model-a', group: '分组' },
    { id: 'beta', name: 'Beta', url: 'https://beta.invalid/v1', key: 'fixture-beta', model: 'model-b' },
    { id: 'local', name: 'Local', url: 'https://local.invalid/v1', key: '', model: '' },
];
const fixture = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>
body{margin:8px;font:16px sans-serif;background:#eee;color:#222}#extensionsMenu{position:fixed;left:12px;top:14px;width:180px;height:65px}#rm_api_block{margin-top:100px;width:min(100%, 540px)}
</style><div id="extensionsMenu"></div><div id="rm_api_block"><h3>API Connections</h3><select id="main_api"><option value="textgenerationwebui">Text</option><option value="openai">Chat</option></select><div id="connector"></div></div><div id="extensions_settings2"></div>`;
const timeout = { timeout: 3500 };
const wait = (page, fn, arg) => page.waitForFunction(fn, arg, timeout);
const activate = async (locator) => (await locator.page().evaluate(() => matchMedia('(pointer: coarse)').matches))
    ? locator.tap(timeout) : locator.click(timeout);

async function setup(page, { lateWand = false } = {}) {
    await page.goto('http://fixture.invalid/');
    await page.addScriptTag({ path: require.resolve('jquery') });
    await page.addStyleTag({ path: process.env.AQS_BASELINE_CSS || path.join(root, 'style.css') });
    await page.evaluate((profiles) => {
        const $ = window.$;
        let persisted = {};
        try { persisted = JSON.parse(localStorage.getItem('aqs-regression-state') || '{}') || {}; } catch { /* fresh fixture */ }
        const state = window.testState = {
            theme: persisted.theme, quickModelCols: persisted.quickModelCols,
            profiles: persisted.profiles || profiles, connects: [], lookup: [], requests: [], nextId: 0, suspended: 0,
            validationAttempts: 0, suppressedValidations: 0, automaticValidations: 0,
            secrets: persisted.secrets || [{ id: 'native', value: 'native-test', label: '我的 API 快切备用', active: true }],
            vertexServiceAccountJson: persisted.vertexServiceAccountJson || '{"type":"service_account","project_id":"fixture-sa"}',
            vertexApiKey: persisted.vertexApiKey || '',
            nativeWriteId: (persisted.secrets || []).filter(item => String(item.id).startsWith('native-written-')).length,
            rotations: [], persistedProfiles: null, secretStateRefreshes: 0,
        };
        const persistFixture = () => {
            const { theme, quickModelCols, profiles, secrets } = state;
            localStorage.setItem('aqs-regression-state', JSON.stringify({ theme, quickModelCols, profiles, secrets }));
        };
        window.__TAURITAVERN__ = {};
        const bus = new EventTarget();
        const eventSource = { on: (name, fn) => bus.addEventListener(name, e => fn(e.detail)), emit: (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail })) };
        const context = {
            eventSource,
            eventTypes: {
                SECRET_WRITTEN: 'secret_written', SECRET_ROTATED: 'secret_rotated', SECRET_DELETED: 'secret_deleted',
                CHATCOMPLETION_SOURCE_CHANGED: 'chatcompletion_source_changed',
            },
            extensionSettings: { st_api_switcher: state },
            mainApi: 'textgenerationwebui',
            chatCompletionSettings: { chat_completion_source: 'custom', custom_api_format: 'openai_compat', custom_url: '', custom_model: '' },
            saveSettingsDebounced() {
                state.settingsSaves = (state.settingsSaves || 0) + 1;
                state.persistedProfiles = JSON.parse(JSON.stringify(state.profiles));
                persistFixture();
            },
            getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
        };
        state.context = context;
        window.SillyTavern = { getContext: () => context };
        state.rotateNativeSecret = (key, id) => {
            if (key !== 'api_key_custom') throw Error('wrong secret key');
            if (!state.secrets.some(item => item.id === id)) throw Error('secret id missing');
            state.rotations.push({ key, id });
            for (const entry of state.secrets) entry.active = entry.id === id;
            state.secretStateRefreshes++;
            persistFixture();
            $('#main_api').trigger('change');
            eventSource.emit('secret_rotated', key);
        };
        window.toastr = new Proxy({}, { get: (_, level) => (message) => { state.lastToast = { level, message }; } });
        const source = $('<select id="chat_completion_source"><option value="openai">OpenAI</option><option value="vertexai">Google Vertex AI</option><option value="custom">OpenAI Chat Completions</option><option value="custom_openai_responses">OpenAI Responses</option><option value="custom_claude_messages">Claude Messages</option><option value="custom_gemini_generate_content">Gemini Generate Content</option><option value="custom_gemini_interactions">Gemini Interactions</option></select>');
        const formatBySource = {
            custom: 'openai_compat',
            custom_openai_responses: 'openai_responses',
            custom_claude_messages: 'claude_messages',
            custom_gemini_generate_content: 'gemini_generate_content',
            custom_gemini_interactions: 'gemini_interactions',
        };
        const controls = $('<div><input id="custom_api_url_text"><input id="custom_model_id"><input id="api_key_custom" type="password"></div>');
        const vertexControls = $('<div><select id="vertexai_auth_mode"><option value="full">Full Version (Service Account)</option><option value="express">Express Mode</option></select><input id="vertexai_region"><select id="model_vertexai_select"><option value="gemini-2.0-flash">gemini-2.0-flash</option></select><input id="api_key_vertexai" type="password"></div>');
        const button = $('<button id="api_button_openai">Connect</button>');
        const connect = function (event) {
            event.stopPropagation();
            state.validationAttempts++;
            if (state.suspended) { state.suppressedValidations++; return; }
            const key = String($('#api_key_custom').val() ?? '');
            if (key) {
                state.completeNativeWrite = () => {
                    for (const entry of state.secrets) entry.active = false;
                    const id = 'native-written-' + (++state.nativeWriteId);
                    state.secrets.push({ id, value: key, label: 'TT 原生保存', active: true });
                    persistFixture();
                    $('#api_key_custom').val('').trigger('input');
                    eventSource.emit('secret_written', 'api_key_custom');
                };
                if (!state.holdNativeWrite) queueMicrotask(state.completeNativeWrite);
            }
            const selectedSource = String(source.val() || '');
            const apiFormat = formatBySource[selectedSource] || 'openai_compat';
            context.chatCompletionSettings = {
                ...context.chatCompletionSettings,
                chat_completion_source: selectedSource.startsWith('custom') ? 'custom' : selectedSource,
                custom_api_format: apiFormat,
                custom_url: String($('#custom_api_url_text').val() || ''),
                custom_model: String($('#custom_model_id').val() || ''),
            };
            state.connects.push({ url: $('#custom_api_url_text').val(), model: $('#custom_model_id').val(), key: key || state.secrets.find(x => x.active)?.value });
        };
        button.on('click', connect);
        source.on('change', () => {
            controls.detach();
            vertexControls.detach();
            const selectedSource = String(source.val() || '');
            if (formatBySource[selectedSource]) button.before(controls);
            else if (selectedSource === 'vertexai') button.before(vertexControls);
            context.chatCompletionSettings = {
                ...context.chatCompletionSettings,
                chat_completion_source: selectedSource.startsWith('custom') ? 'custom' : selectedSource,
                custom_api_format: formatBySource[selectedSource] || 'openai_compat',
                custom_url: String($('#custom_api_url_text').val() || ''),
                custom_model: String($('#custom_model_id').val() || ''),
                vertexai_auth_mode: String($('#vertexai_auth_mode').val() || 'full'),
                vertexai_region: String($('#vertexai_region').val() || ''),
                vertexai_model: String($('#model_vertexai_select').val() || ''),
            };
            state.validationAttempts++;
            if (state.suspended) state.suppressedValidations++;
            else state.automaticValidations++;
        });
        $('#main_api').on('change', function () {
            context.mainApi = this.value;
            source.detach(); button.detach(); controls.detach(); vertexControls.detach();
            if (this.value === 'openai') {
                $('#connector').append(source, button);
                const selectedSource = String(source.val() || '');
                if (formatBySource[selectedSource]) button.before(controls);
                else if (selectedSource === 'vertexai') button.before(vertexControls);
            }
        });
        const original = window.fetch;
        window.fetch = async (url, options) => {
            if (!url.startsWith('/api/')) return original(url, options);
            const body = options.body ? JSON.parse(options.body) : {};
            const json = (data, status) => Response.json(data, { status });
            if (options.signal?.aborted) throw options.signal.reason;
            state.requests.push(url);
            if (url.endsWith('/secrets/read')) {
                if (state.delaySecretRead) await new Promise(resolve => { state.secretReadPending = resolve; });
                return json({
                    api_key_custom: state.secrets,
                    api_key_vertexai: Boolean(state.vertexApiKey),
                    vertexai_service_account_json: Boolean(state.vertexServiceAccountJson),
                });
            }
            if (url.endsWith('/secrets/write')) {
                if (state.failWrite) return json({ error: true }, 503);
                if (body.key === 'vertexai_service_account_json') {
                    throw Error('Forbidden: vertexai_service_account_json must never be written');
                }
                if (body.key === 'api_key_vertexai') {
                    state.vertexApiKey = body.value;
                    localStorage.setItem('aqs-regression-state', JSON.stringify({
                        profiles: state.profiles, secrets: state.secrets,
                        vertexServiceAccountJson: state.vertexServiceAccountJson, vertexApiKey: state.vertexApiKey,
                    }));
                    return json({ ok: true });
                }
                for (const entry of state.secrets) entry.active = false;
                const id = 'fixture-' + ++state.nextId;
                state.secrets.push({ id, value: body.value, label: body.label, active: true });
                persistFixture();
                return json({ id });
            }
            if (url.endsWith('/secrets/rotate')) {
                if (body.key !== 'api_key_custom' || !state.secrets.some(item => item.id === body.id)) return json({ error: true }, 404);
                if (state.holdRotate) await new Promise(resolve => { state.releaseRotate = resolve; });
                state.rotations.push({ key: body.key, id: body.id });
                for (const item of state.secrets) item.active = item.id === body.id;
                persistFixture();
                return json({ ok: true });
            }
            if (url.endsWith('/secrets/delete')) {
                assertSpecific(body.id);
                state.secrets = state.secrets.filter(item => item.id !== body.id);
                persistFixture();
                return json({ ok: true });
            }
            if (url.endsWith('/chat-completions/status')) {
                const lookup = { ...body, submittedCustomUrl: body.custom_url, custom_url: body.custom_url || body.reverse_proxy };
                state.lookup.push(lookup);
                const formats = ['openai_compat', 'openai_responses', 'claude_messages', 'gemini_generate_content', 'gemini_interactions'];
                if (body.chat_completion_source !== 'custom' || !formats.includes(body.custom_api_format)) {
                    return json({ error: true, message: '状态请求必须使用 canonical custom + custom_api_format' }, 400);
                }
                const base = body.custom_url || body.reverse_proxy;
                if (!base || body.custom_include_headers) {
                    return json({ error: true, message: '状态请求不得携带旧 header 鉴权' }, 400);
                }
                if (body.secret_id) {
                    if (body.custom_url !== base || body.reverse_proxy !== undefined || body.proxy_password !== undefined
                        || !state.secrets.some(item => item.id === body.secret_id)) {
                        return json({ error: true, message: '绑定密钥请求格式错误' }, 400);
                    }
                } else if (body.custom_url !== '' || body.reverse_proxy !== base || typeof body.proxy_password !== 'string') {
                    return json({ error: true, message: '显式 Key 请求格式错误' }, 400);
                }
                const nativeKey = body.secret_id ? state.secrets.find(item => item.id === body.secret_id) : null;
                if (state.delayLookup) await new Promise((resolve, reject) => {
                    state.releaseLookup = resolve;
                    options.signal.addEventListener('abort', () => { state.aborted = true; reject(options.signal.reason); }, { once: true });
                });
                const models = state.nativeModelsByFormat?.[lookup.custom_url + '|' + body.custom_api_format]
                    || state.nativeModels?.[lookup.custom_url]
                    || (nativeKey ? state.nativeModels?.[lookup.custom_url] : null);
                if (models) return json({ data: models.map(id => ({ id })) });
                if (state.denyLookup) return json({ error: true, message: '请在 TT 信任此端点', data: { data: [] } });
                return json({ data: { data: Array.from({ length: 28 }, (_, id) => ({ id: 'fixture-model-' + String(id).padStart(2, '0') })) } });
            }
            if (url.endsWith('/discover')) return json([{ name: 'third-party/st-api-switcher', type: 'local' }]);
            if (url.endsWith('/extensions/version') && state.extensionVersionUnavailable) return json({}, 503);
            return json({ isUpToDate: true });
        };
        function assertSpecific(id) { if (!id || id === 'native') throw Error('Attempt to delete native key'); }
        window.testViewport = (width, height, offsetTop = 0) => {
            const viewport = Object.assign(new EventTarget(), { width, height, offsetLeft: 0, offsetTop });
            Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
            window.dispatchEvent(new Event('resize'));
        };
    }, initial);
    if (lateWand) await page.evaluate(() => {
        const menu = document.getElementById('extensionsMenu');
        const trigger = document.createElement('div');
        trigger.id = 'extensionsMenuButton';
        menu.replaceWith(trigger);
        testState.wandMenu = menu;
    });
    await page.addScriptTag({ path: process.env.AQS_BASELINE_JS || path.join(root, 'index.js') });
    await page.locator(lateWand ? '#aqs_add_btn' : '#aqs_wand_btn').waitFor(timeout);
}

async function bounds(page, selector, width, height, top = 0) {
    await wait(page, ({ selector, width, height, top }) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box?.width > 0 && box.height > 0 && box.left >= -1 && box.top >= top - 1
            && box.right <= width + 1 && box.bottom <= height + top + 1;
    }, { selector, width, height, top });
    const box = await page.locator(selector).boundingBox(timeout);
    assert.ok(box && box.width > 0 && box.height > 0, selector + ' has a visible box');
    assert.ok(box.x >= -1 && box.y >= top - 1 && box.x + box.width <= width + 1 && box.y + box.height <= height + top + 1,
        `${selector} outside ${width}×${height}+${top}: ${JSON.stringify(box)}`);
    return box;
}

async function switchAndWait(page, name, count) {
    await activate(page.locator('#aqs_api_embed').getByRole('button', { name, exact: false }).first());
    try { await wait(page, (n) => testState.connects.length === n, count); }
    catch (error) {
        const state = await page.evaluate(() => ({ toast: testState.lastToast, secrets: testState.secrets.map(({ id, active }) => ({ id, active })) }));
        throw new Error(error.message + ' · state=' + JSON.stringify(state), { cause: error });
    }
}

async function openCardAction(page, card, action) {
    await activate(card.getByRole('button', { name: '站点操作' }));
    await activate(page.locator('.aqs-card-popover').getByRole('button', { name: action, exact: true }));
}

async function openNewSite(page) {
    const search = page.locator('.aqs-settings-toolbar input');
    const measure = () => search.evaluate(el => {
        const { x, y, width } = el.getBoundingClientRect();
        const drawer = el.closest('.aqs-settings-layout').getBoundingClientRect();
        return [x - drawer.x, y - drawer.y, width];
    });
    const before = await measure();
    await activate(page.locator('#aqs_add_btn'));
    assert.deepEqual(await measure(), before);
    await page.locator('#aqs_create_slot #aqs_form_shell').waitFor(timeout);
}

const scenarios = {
    async updateFallback(page) {
        const { version } = require('../manifest.json');
        const [major, minor, patch] = version.split('.').map(Number);
        const requests = [];
        await page.route(/^https:\/\/.*\/manifest\.json$/, route => {
            requests.push(route.request().url());
            return requests.length < 3
                ? route.fulfill({ status: 503 })
                : route.fulfill({
                    headers: { 'Access-Control-Allow-Origin': '*' },
                    json: { version: `${major}.${minor}.${patch + 1}` },
                });
        });
        await page.evaluate(() => { testState.extensionVersionUnavailable = true; });
        assert.equal(await page.locator('.aqs-sys-ver').textContent(), `v${version}`);
        await activate(page.locator('#aqs_update_btn'));
        const update = page.locator('#aqs_update_btn.aqs-update-avail');
        await update.waitFor(timeout);
        assert.match(await update.textContent(), /新版本/);
        assert.deepEqual(requests, [
            'https://raw.githubusercontent.com/hikorido/st-api-switcher/main/manifest.json',
            'https://cdn.jsdelivr.net/gh/hikorido/st-api-switcher@main/manifest.json',
            'https://fastly.jsdelivr.net/gh/hikorido/st-api-switcher@main/manifest.json',
        ]);
    },
    async search(page) {
        await activate(page.locator('#aqs_wand_btn'));
        const field = page.locator('#aqs_quick_panel input');
        await field.pressSequentially('Beta', timeout);
        assert.equal(await field.inputValue(), 'Beta');
        assert.equal(await field.evaluate(el => el === document.activeElement), true);
        assert.equal(await page.locator('#aqs_embed_search input').inputValue(), 'Beta');
        assert.equal(await page.locator('.aqs-settings-toolbar input').inputValue(), 'Beta');
        assert.equal(await page.locator('#aqs_api_embed_body .aqs-qp-item').count(), 1);
        await activate(page.getByRole('button', { name: '关闭快切' }));
        assert.equal(await page.locator('#aqs_quick_panel').isVisible(), false);
        assert.equal(await page.locator('#extensionsMenu').isVisible(), true);
    },
    async viewport(page, size, _alternate, touch) {
        const longModel = 'provider/' + 'long-unbroken-model-'.repeat(9);
        await page.evaluate(model => {
            testState.nativeModels = {
                'https://models.invalid/v1': [
                    ...Array.from({ length: 28 }, (_, id) => 'fixture-model-' + String(id).padStart(2, '0')),
                    model,
                ],
            };
        }, longModel);
        await openNewSite(page);
        await page.locator('#aqs_url').fill('https://models.invalid/v1', timeout);
        await page.locator('#aqs_key').fill('fixture-own');
        await activate(page.locator('#aqs_fetch_models'));
        const list = page.locator('.aqs-modal-list');
        const row = list.locator('.aqs-modal-item').first();
        await row.waitFor(timeout);
        const measureRow = () => row.evaluate(el => {
            const style = getComputedStyle(el);
            return { height: el.getBoundingClientRect().height, radius: style.borderRadius, duration: style.transitionDuration };
        });
        assert.deepEqual(await measureRow(), { height: touch ? 36 : 30, radius: '10px', duration: '0.18s, 0.18s' });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        assert.equal((await measureRow()).duration, '0s, 0s');
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        const modal = await bounds(page, '.aqs-modal-box', size.width, size.height);
        const maxWidth = await page.evaluate(() => 32 * parseFloat(getComputedStyle(document.documentElement).fontSize));
        assert.ok(Math.abs(modal.width - Math.min(size.width - 16, maxWidth)) < 1, `Unexpected modal width ${modal.width}`);
        assert.ok(Math.abs(modal.x + modal.width / 2 - size.width / 2) < 1);
        assert.equal(await page.locator('.aqs-modal-filter').evaluate(el => el === document.activeElement), !touch);
        await activate(page.locator('.aqs-modal-filter'));
        await page.evaluate(({ width }) => testViewport(width, 235, 30), size);
        await bounds(page, '.aqs-modal-box', size.width, 235, 30);
        const scroller = await list.boundingBox();
        const target = { x: Math.round(scroller.x + scroller.width / 2), y: Math.round(scroller.y + scroller.height - 12) };
        if (touch) {
            const cdp = await page.context().newCDPSession(page);
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [target] });
            for (let offset = 8; offset <= 60; offset += 8) {
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: target.x, y: target.y - offset }] });
            }
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
            await page.mouse.move(target.x, target.y);
            await page.mouse.wheel(0, 100);
        }
        await list.evaluate(el => new Promise((resolve, reject) => {
            if (el.scrollTop > 0) return resolve();
            el.addEventListener('scroll', resolve, { once: true });
            setTimeout(() => reject(Error('Touch did not scroll model list')), 1000);
        }));
        assert.equal(await page.locator('#aqs_model').inputValue(), '');
        await page.locator('.aqs-modal-filter').fill(longModel);
        const modelName = list.getByText(longModel, { exact: true });
        assert.equal(await modelName.evaluate(el => {
            return el.scrollWidth <= el.clientWidth + 1
                && el.offsetHeight > parseFloat(getComputedStyle(el).lineHeight);
        }), true);
        await page.locator('.aqs-modal-filter').fill('model-19');
        await activate(page.getByRole('checkbox', { name: 'fixture-model-19' }));
        await activate(page.getByRole('button', { name: /^确认更新/ }));
        assert.equal(await page.locator('#aqs_model').inputValue(), 'fixture-model-19');
        assert.equal(await page.locator('#aqs_model_modal').count(), 0);
        assert.equal(await page.evaluate(() => document.body.style.overflow), '');
    },
    async connection(page) {
        await switchAndWait(page, 'Alpha', 1);
        await switchAndWait(page, 'Beta', 2);
        await switchAndWait(page, 'Local', 3);
        const state = await page.evaluate(() => ({ connects: testState.connects, secrets: testState.secrets, suspended: testState.suspended }));
        assert.deepEqual(state.connects, initial.map(p => ({ url: p.url, model: p.model, key: p.key })));
        assert.equal(state.suspended, 0);
        assert.deepEqual(state.secrets.map(s => [s.id === 'native', s.active, s.value]), [[true, false, 'native-test'], [false, true, '']]);
        await page.evaluate(() => { testState.failWrite = true; });
        await activate(page.locator('#aqs_api_embed').getByRole('button', { name: '使用默认模型：Alpha', exact: true }));
        await wait(page, () => testState.lastToast?.level === 'error');
        assert.equal(await page.evaluate(() => testState.connects.length), 3);
    },
    async lookup(page) {
        await openNewSite(page);
        await page.locator('#aqs_url').fill('https://models.invalid/v1', timeout);
        await page.locator('#aqs_key').fill('fixture-own');
        await page.evaluate(() => { testState.delayLookup = true; });
        await activate(page.locator('#aqs_fetch_models'));
        await wait(page, () => testState.lookup.length === 1);
        await activate(page.getByRole('button', { name: '关闭', exact: true }));
        await wait(page, () => testState.aborted);
        await page.evaluate(() => { testState.delayLookup = false; testState.denyLookup = true; });
        await activate(page.locator('#aqs_fetch_models'));
        await page.getByText('请在 TT 信任此端点').waitFor(timeout);
        assert.equal(await page.locator('#aqs_model_modal').count(), 1);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#aqs_model_modal').count(), 0);
        const state = await page.evaluate(() => ({ lookups: testState.lookup, secret: testState.secrets[0], writes: testState.nextId }));
        assert.equal(state.lookups.length, 2);
        assert.equal(state.writes, 0);
        assert.equal(state.secret.active, true);
        assert.ok(state.lookups.every(call => call.chat_completion_source === 'custom'
            && call.custom_api_format === 'openai_compat'
            && call.submittedCustomUrl === ''
            && call.reverse_proxy === 'https://models.invalid/v1'
            && call.proxy_password === 'fixture-own'
            && !Object.hasOwn(call, 'custom_include_headers')
            && !Object.hasOwn(call, 'secret_id')));
        await page.evaluate(() => { testState.denyLookup = false; });
        const draft = page.locator('#aqs_model');
        await draft.fill('manual-alias\nfixture-model-01');
        await activate(page.locator('#aqs_fetch_models'));
        await page.getByText('手动保留', { exact: true }).waitFor(timeout);
        assert.equal(await page.getByRole('checkbox', { name: 'fixture-model-01', exact: true }).isChecked(), true);
        const search = page.getByRole('searchbox', { name: '搜索模型' });
        await search.fill('fixture-model-19');
        await search.press('Enter');
        assert.equal(await page.getByRole('button', { name: '设为默认：fixture-model-19' }).isHidden(), true);
        await activate(page.getByRole('checkbox', { name: 'fixture-model-19', exact: true }));
        await activate(page.getByRole('button', { name: '设为默认：fixture-model-19' }));
        await activate(page.getByRole('button', { name: /^确认更新/ }));
        assert.equal(await draft.inputValue(), 'fixture-model-19\nmanual-alias\nfixture-model-01');

        await activate(page.locator('#aqs_fetch_models'));
        await page.getByText('手动保留', { exact: true }).waitFor(timeout);
        await page.evaluate(() => $('#aqs_model').val('updated-draft').trigger('input'));
        await activate(page.getByRole('button', { name: /^确认更新/ }));
        assert.equal(await draft.inputValue(), 'updated-draft');
        assert.equal(await page.locator('#aqs_model_modal').count(), 0);
    },
    async drawers(page, size, alternate) {
        await activate(page.locator('#aqs_wand_btn'));
        await page.setViewportSize(alternate);
        await bounds(page, '#aqs_quick_panel', alternate.width, alternate.height);
        await page.setViewportSize(size);
        await bounds(page, '#aqs_quick_panel', size.width, size.height);
        await openNewSite(page);
        await page.locator('#aqs_url').fill('https://draft.invalid/v1');
        await page.evaluate(() => {
            for (const selector of ['#extensions_settings2', '#extensionsMenu', '#rm_api_block']) {
                const host = document.querySelector(selector);
                host.replaceWith(host.cloneNode(false));
            }
        });
        await page.locator('#aqs_url').waitFor(timeout);
        assert.equal(await page.locator('#aqs_url').inputValue(), 'https://draft.invalid/v1');
        assert.equal(await page.locator('#aqs_wand_btn').count(), 1);
        assert.equal(await page.locator('#aqs_api_embed').count(), 1);
        // 快切面板浮在 API 抽屉之上；先收起，才能点到抽屉里的嵌入区。
        await activate(page.locator('#aqs_wand_btn'));
        assert.equal(await page.locator('#aqs_quick_panel').isVisible(), false);
        await activate(page.locator('#aqs_api_embed_toggle'));
        assert.equal(await page.locator('#aqs_embed_search input').isVisible(), false);
        await activate(page.locator('#aqs_api_embed_toggle'));
        assert.equal(await page.locator('#aqs_embed_search input').isVisible(), true);
    },
    async wandHost(page) {
        await setup(page, { lateWand: true });
        assert.equal(await page.locator('#aqs_wand_btn').count(), 0);
        await page.evaluate(() => document.body.append(testState.wandMenu));
        await page.locator('#extensionsMenu > #aqs_wand_btn').waitFor(timeout);
        await page.evaluate(() => {
            // A provisional menu that matches the selector but is not TT's canonical #extensionsMenu.
            const other = document.createElement('div');
            other.id = 'extensions_menu';
            testState.wandMenu.before(other);
            testState.provisionalMenu = other;
            // Replacing the API host forces the same observer that handles the wand to run.
            const api = document.getElementById('rm_api_block');
            api.replaceWith(api.cloneNode(false));
        });
        await page.locator('#aqs_api_embed').waitFor(timeout);
        assert.equal(await page.evaluate(() => document.getElementById('aqs_wand_btn')?.parentElement === testState.wandMenu), true);
        await page.evaluate(() => testState.wandMenu.remove());
        await page.locator('#extensions_menu > #aqs_wand_btn').waitFor(timeout);
        await page.evaluate(() => document.body.append(testState.wandMenu));
        // Once TT's canonical menu is back, the wand re-homes to it.
        await page.waitForFunction(() => document.getElementById('aqs_wand_btn')?.parentElement === testState.wandMenu, null, timeout);
        assert.equal(await page.locator('#aqs_wand_btn').count(), 1);
        await activate(page.locator('#aqs_wand_btn'));
        await page.locator('#aqs_quick_panel').waitFor(timeout);
    },
    async narrowCards(page, size) {
        await page.addStyleTag({ content: `
            #extensions_settings2 { display: flex; flex-direction: column; width: 240px; overflow: hidden; white-space: nowrap; }
            .inline-drawer-content { width: 100%; }
            .menu_button { display: flex; width: fit-content; text-overflow: ellipsis; overflow: hidden; }
        ` });
        const model = 'organization/' + 'long-unbroken-model-'.repeat(13);
        const host = 'https://beta.invalid/' + 'long-endpoint-'.repeat(8) + '/v1';
        await activate(page.getByRole('button', { name: '收藏 Beta' }).locator('..').locator('..').getByRole('button', { name: '编辑' }));
        await page.locator('#aqs_model').fill(model + '\nshort-model');
        await page.locator('#aqs_url').fill(host);
        await activate(page.locator('#aqs_save'));
        const card = page.locator('#aqs_profile_list .aqs-card').filter({ hasText: 'Beta' });
        await page.setViewportSize({ width: 240, height: 380 });
        const embed = page.locator('#aqs_api_embed');
        await embed.evaluate(el => { el.style.width = '240px'; });
        const beta = embed.locator('[data-profile-id="beta"] .aqs-qp-item');
        await activate(beta);
        const grid = embed.locator('.aqs-qp-model-list');
        assert.equal(await grid.getAttribute('data-cols'), '2');
        await activate(embed.getByRole('button', { name: '切换到单列' }));
        const choice = grid.locator('.aqs-qp-name').first();
        assert.equal(await choice.innerText(), model);
        assert.equal(await choice.evaluate(el => el.scrollWidth <= el.clientWidth && getComputedStyle(el).whiteSpace === 'normal'), true);
        await activate(page.locator('#aqs_wand_btn'));
        await bounds(page, '#aqs_quick_panel', 240, 380);
        const quick = page.locator('#aqs_quick_panel');
        assert.equal(await quick.locator('.aqs-qp-model-list .aqs-qp-name').first().innerText(), model);
        assert.equal(await quick.locator('.aqs-qp-model-list').getAttribute('data-cols'), '1');
        const heading = quick.locator('.aqs-qp-group').first();
        assert.ok(await heading.evaluate(el => {
            const arrow = el.querySelector('.aqs-group-chevron');
            const padding = parseFloat(getComputedStyle(el).paddingRight);
            return Math.abs(el.getBoundingClientRect().right - arrow.getBoundingClientRect().right - padding) < 1;
        }));
        const modelChoices = [quick, embed].map(panel => panel.getByRole('button', { name: 'short-model', exact: true }));
        const nodes = await Promise.all(modelChoices.map(modelChoice => modelChoice.elementHandle(timeout)));
        await activate(modelChoices[0]);
        await wait(page, () => testState.connects.at(-1)?.model === 'short-model'
            && document.querySelectorAll('.aqs-qp-model-choice[aria-current="true"]').length === 2);
        for (const node of nodes) {
            assert.equal(await node.evaluate(el => el.isConnected && el.getAttribute('aria-current') === 'true'), true);
        }
        await activate(page.locator('#aqs_quick_close'));
        await activate(card.getByRole('button', { name: '编辑' }));
        assert.equal(await card.locator('#aqs_url').inputValue(), host);
        const dimensions = await card.evaluate(el => {
            const within = node => node.scrollWidth <= node.clientWidth + 1;
            const drawer = el.closest('#extensions_settings2');
            const io = [...drawer.querySelectorAll('.aqs-io-btns button')].map(button => button.getBoundingClientRect());
            return {
                drawer: within(drawer), card: within(el), url: within(el.querySelector('.aqs-card-url')),
                io: io.every(button => button.top === io[0].top),
            };
        });
        assert.deepEqual(dimensions, { drawer: true, card: true, url: true, io: true });
        assert.ok((await card.boundingBox()).width <= Math.min(240, size.width));
        await setup(page);
        assert.equal(await page.locator('#aqs_api_embed .aqs-cols-toggle').getAttribute('aria-pressed'), 'true');
    },
    async bindingTargets(page) {
        await switchAndWait(page, 'Alpha', 1);
        const bind = page.locator('#aqs_bind_native_key');
        const picker = page.locator('#aqs_native_key_picker');
        const select = page.locator('#aqs_native_key_select');
        const apply = page.locator('#aqs_native_key_apply');
        const feedback = page.locator('#aqs_sync_feedback');
        const cards = page.locator('#aqs_profile_list .aqs-card');
        await openNewSite(page);
        await page.locator('#aqs_name').fill('Same URL, second site');
        await page.locator('#aqs_url').fill(initial[0].url);
        await page.locator('#aqs_model').fill('typed-model');
        await page.locator('#aqs_api_format').selectOption('openai_responses');
        await activate(bind);
        assert.match(await feedback.innerText(), /接口格式与 TT 当前连接不一致/);
        assert.equal(await picker.isVisible(), false);
        await page.locator('#aqs_api_format').selectOption('openai_compat');
        await activate(bind);
        await select.selectOption('native');
        await activate(apply);
        await wait(page, () => testState.persistedProfiles.some(p => p.name === 'Same URL, second site' && p.nativeKeyId === 'native'));
        assert.deepEqual(await page.evaluate(() => {
            const original = testState.persistedProfiles.find(p => p.id === 'alpha');
            const added = testState.persistedProfiles.find(p => p.name === 'Same URL, second site');
            return [original.name, original.key, original.nativeKeyId || '', added.models];
        }), ['Alpha', 'fixture-alpha', '', ['typed-model']]);
        await activate(page.locator('#aqs_save'));
        const rotations = await page.evaluate(() => testState.rotations.length);
        await activate(bind);
        assert.match(await feedback.innerText(), /当前地址有多个站点/);
        assert.equal(await picker.isVisible(), false);
        assert.equal(await page.evaluate(() => testState.rotations.length), rotations);

        await activate(cards.filter({ has: page.getByText('Alpha', { exact: true }) }).getByRole('button', { name: '编辑' }));
        await page.locator('#aqs_model').fill('');
        await activate(page.locator('#aqs_group_picker').getByRole('button', { name: '分组', exact: true }));
        await page.evaluate(() => { testState.holdRotate = true; });
        await activate(bind);
        await select.selectOption('native');
        await activate(apply);
        await wait(page, () => typeof testState.releaseRotate === 'function');
        await page.locator('#aqs_name').fill('Alpha renamed');
        await activate(page.locator('#aqs_save'));
        assert.match(await feedback.innerText(), /正在绑定密钥/);
        await page.evaluate(() => { testState.holdRotate = false; testState.releaseRotate(); });
        await wait(page, () => document.getElementById('aqs_sync_feedback').textContent.includes('站点未绑定'));
        assert.equal(await page.evaluate(() => testState.persistedProfiles.find(p => p.id === 'alpha').name), 'Alpha');
        await activate(bind);
        await select.selectOption('native');
        await activate(apply);
        await wait(page, () => testState.persistedProfiles.find(p => p.id === 'alpha')?.nativeKeyId === 'native');
        assert.deepEqual(await page.evaluate(() => {
            const p = testState.persistedProfiles.find(p => p.id === 'alpha');
            return [p.name, p.models, p.group, p.key];
        }), ['Alpha renamed', [], '', '']);
    },
    async filtersAndBack(page) {
        await switchAndWait(page, 'Alpha', 1);
        await switchAndWait(page, 'Beta', 2);
        const embed = page.locator('#aqs_api_embed');
        await activate(embed.locator('.aqs-qp-filter[data-filter="recent"]'));
        assert.deepEqual((await embed.locator('.aqs-qp-item .aqs-qp-name').allTextContents()).slice(0, 2), ['Beta', 'Alpha']);

        await activate(page.locator('#aqs_wand_btn'));
        const quick = page.locator('#aqs_quick_panel');
        const back = quick.getByRole('button', { name: '返回上次站点' });
        assert.equal(await back.isDisabled(), false);
        assert.match(await back.getAttribute('title'), /Alpha/);
        await activate(back);
        await wait(page, () => testState.connects.length === 3);
        assert.equal(await page.evaluate(() => testState.connects.at(-1).url), initial[0].url);

        await activate(quick.locator('.aqs-qp-filter[data-filter="favorites"]'));
        await quick.getByText(/还没有收藏站点/).waitFor(timeout);
        assert.equal(await embed.locator('.aqs-qp-filter[data-filter="favorites"]').getAttribute('aria-pressed'), 'true');
        await activate(quick.locator('.aqs-qp-locate'));
        assert.equal(await quick.locator('.aqs-qp-filter[data-filter="all"]').getAttribute('aria-pressed'), 'true');
        assert.match(await quick.locator('.aqs-qp-item.aqs-active').innerText(), /Alpha/);

        await embed.locator('#aqs_embed_search input').fill('Beta');
        assert.equal(await quick.locator('.aqs-search-input').inputValue(), 'Beta');
        assert.equal(await quick.locator('.aqs-qp-item').count(), 1);
        await activate(quick.locator('.aqs-search-clear'));
        assert.equal(await embed.locator('#aqs_embed_search input').inputValue(), '');
        assert.equal(await quick.locator('.aqs-search-input').inputValue(), '');
    },
    async favoritesAndExport(page) {
        await page.evaluate(() => {
            const beta = testState.profiles.find(p => p.name === 'Beta');
            beta.nativeKeyId = 'native';
            beta.apiFormat = 'openai_responses';
            beta.lastCheck = { ok: true, at: 123, count: 28 };
        });
        await activate(page.getByRole('button', { name: '收藏 Beta', exact: true }));
        assert.match(await page.locator('#aqs_api_embed_body .aqs-qp-item').first().innerText(), /Beta/);
        await activate(page.locator('#aqs_wand_btn'));
        assert.match(await page.locator('#aqs_quick_panel .aqs-qp-item').first().innerText(), /Beta/);
        await activate(page.getByRole('button', { name: '关闭快切' }));
        await page.evaluate(() => {
            const create = URL.createObjectURL;
            URL.createObjectURL = function (blob) {
                testState.exported = blob.text().then(JSON.parse);
                return create.call(URL, blob);
            };
        });
        await activate(page.getByRole('button', { name: '导出配置', exact: true }));
        const clean = await page.evaluate(() => testState.exported);
        assert.equal(clean.includesKeys, false);
        assert.ok(clean.profiles.every(p => !Object.hasOwn(p, 'key')));
        assert.equal(clean.profiles.find(p => p.name === 'Beta').favorite, true);
        const beta = clean.profiles.find(p => p.name === 'Beta');
        assert.equal(beta.apiFormat, 'openai_responses');
        assert.equal(Object.hasOwn(beta, 'nativeKeyId'), false);
        assert.equal(Object.hasOwn(beta, 'lastCheck'), false);
        const input = page.locator('#aqs_import_file');
        await input.setInputFiles({ name: 'clean.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([beta])) });
        await wait(page, () => testState.lastToast?.message?.includes('更新 1'));
        assert.equal(await page.evaluate(() => testState.profiles.find(p => p.name === 'Beta').key), 'fixture-beta');
        const accept = page.waitForEvent('dialog').then(dialog => dialog.accept());
        await activate(page.getByRole('button', { name: '完整备份', exact: true }));
        await accept;
        const full = await page.evaluate(() => testState.exported);
        assert.equal(full.includesKeys, true);
        const fullBeta = full.profiles.find(p => p.name === 'Beta');
        assert.equal(fullBeta.key, 'fixture-beta');
        assert.equal(fullBeta.apiFormat, 'openai_responses');
        assert.equal(Object.hasOwn(fullBeta, 'nativeKeyId'), false);
        assert.equal(Object.hasOwn(fullBeta, 'lastCheck'), false);
    },
    async nativeSync(page) {
        await switchAndWait(page, 'Alpha', 1);
        const key = page.locator('#api_key_custom');
        await page.evaluate(() => { testState.holdNativeWrite = true; });
        await key.fill('fixture-key-1');
        await activate(page.locator('#api_button_openai'));
        assert.equal(await page.evaluate(() => testState.profiles.find(p => p.name === 'Alpha').key), 'fixture-alpha');
        await page.evaluate(() => testState.completeNativeWrite());
        await wait(page, () => testState.profiles.find(p => p.name === 'Alpha')?.nativeKeyId === 'native-written-1');
        assert.equal(await page.evaluate(() => testState.profiles.find(p => p.name === 'Alpha').key), '');
        await page.evaluate(() => { testState.holdNativeWrite = false; });
        await page.evaluate(() => { testState.nativeModels = { 'https://blank.invalid/v1': ['new-model'] }; });
        await page.locator('#custom_api_url_text').fill('https://blank.invalid/v1');
        await page.locator('#custom_model_id').fill('model-a');
        await key.fill('fixture-new-domain');
        await activate(page.locator('#api_button_openai'));
        await page.getByText(/本站没有所填模型/).waitFor(timeout);
        assert.deepEqual(await page.evaluate(() => {
            const p = testState.profiles.find(p => p.name === 'blank.invalid');
            return [p.key, p.nativeKeyId, p.models, p.model];
        }), ['', 'native-written-2', [], '']);
        await switchAndWait(page, 'Beta', 4);
        await switchAndWait(page, 'blank.invalid', 5);
        assert.equal(await page.evaluate(() => testState.connects.at(-1).key), 'fixture-new-domain');
        await page.locator('#custom_api_url_text').fill('https://bound.invalid/v1/chat/completions');
        await page.locator('#custom_model_id').fill('bound-model');
        await page.evaluate(() => {
            testState.nativeModels['https://bound.invalid/v1'] = ['bound-model'];
            testState.secrets.push({ id: 'fixture-owned-temp', value: 'temporary-test', label: 'API 快切', active: false });
            testState.context.extensionSettings.st_api_switcher.secretIds.push('fixture-owned-temp');
            testState.rotateNativeSecret('api_key_custom', 'fixture-owned-temp');
        });
        await activate(page.locator('#api_button_openai'));
        await wait(page, () => testState.profiles.find(p => p.name === 'bound.invalid')?.needsKey === true);
        assert.equal(await page.evaluate(() => testState.lookup.some(x => x.custom_url === 'https://bound.invalid/v1')), false);
        await page.evaluate(() => {
            testState.secrets.find(entry => entry.id === 'native').active = false;
        });
        await activate(page.locator('#aqs_bind_native_key'));
        await wait(page, () => document.querySelector('#aqs_native_key_target')?.textContent === 'https://bound.invalid/v1');
        assert.equal(await page.locator('#aqs_native_key_select option').count(), 4);
        assert.equal(await page.locator('#aqs_native_key_apply').isDisabled(), true);
        await page.locator('#aqs_native_key_select').selectOption('native');
        await activate(page.locator('#aqs_native_key_apply'));
        await page.locator('#aqs_native_key_picker').waitFor({ state: 'hidden', ...timeout });
        await wait(page, () => testState.profiles.find(p => p.name === 'bound.invalid')?.model === 'bound-model');
        const bound = await page.evaluate(() => testState.profiles.find(p => p.name === 'bound.invalid'));
        assert.equal(bound.nativeKeyId, 'native');
        assert.equal(bound.key, '');
        const boundLookup = await page.evaluate(() => testState.lookup.find(call => call.custom_url === 'https://bound.invalid/v1'));
        assert.equal(boundLookup.chat_completion_source, 'custom');
        assert.equal(boundLookup.custom_api_format, 'openai_compat');
        assert.equal(boundLookup.secret_id, 'native');
        assert.equal(Object.hasOwn(boundLookup, 'reverse_proxy'), false);
        assert.equal(Object.hasOwn(boundLookup, 'proxy_password'), false);
        assert.equal(Object.hasOwn(boundLookup, 'custom_include_headers'), false);
        const bindingResult = await page.evaluate(() => ({
            active: testState.secrets.find(item => item.id === 'native')?.active,
            rotations: testState.rotations,
            refreshes: testState.secretStateRefreshes,
            savedId: testState.persistedProfiles.find(p => p.name === 'bound.invalid')?.nativeKeyId,
        }));
        assert.equal(bindingResult.active, true);
        assert.ok(bindingResult.rotations.some(item => item.key === 'api_key_custom' && item.id === 'native'));
        assert.ok(bindingResult.refreshes > 0);
        assert.equal(bindingResult.savedId, 'native');
        await page.evaluate(() => {
            testState.secrets.push({ id: 'native-next', value: 'native-next-test', label: '备用切换测试', active: false });
            localStorage.setItem('aqs-regression-state', JSON.stringify({ profiles: testState.profiles, secrets: testState.secrets }));
        });

        const boundCard = page.locator('#aqs_profile_list .aqs-card').filter({ hasText: 'bound.invalid' }).first();
        await activate(boundCard.getByRole('button', { name: '编辑' }));
        await activate(page.locator('#aqs_save'));
        await wait(page, () => testState.profiles.find(p => p.name === 'bound.invalid')?.nativeKeyId === 'native');
        assert.equal(await page.evaluate(() => testState.profiles.find(p => p.name === 'bound.invalid').needsKey), false);

        // Reload from the durable fixture snapshot, retaining TT's secret store and the saved profile ID.
        await page.goto('about:blank');
        await setup(page);
        assert.equal(await page.evaluate(() => testState.profiles.find(p => p.name === 'bound.invalid')?.nativeKeyId), 'native');
        await page.locator('#main_api').selectOption('openai');
        await page.locator('#chat_completion_source').selectOption('custom');
        await page.locator('#custom_api_url_text').fill('https://bound.invalid/v1/chat/completions');
        await page.locator('#custom_model_id').fill('bound-model');
        await page.evaluate(() => testState.rotateNativeSecret('api_key_custom', 'native-next'));
        await wait(page, () => testState.profiles.find(p => p.name === 'bound.invalid')?.nativeKeyId === 'native-next');
        assert.equal(await page.evaluate(() => testState.persistedProfiles.find(p => p.name === 'bound.invalid')?.nativeKeyId), 'native-next');

        await page.locator('#aqs_embed_search input').fill('Beta');
        await switchAndWait(page, 'Beta', 1);
        await page.locator('#aqs_embed_search input').fill('bound.invalid');
        await switchAndWait(page, 'bound.invalid', 2);
        const afterReselect = await page.evaluate(() => ({
            connectedKey: testState.connects.at(-1).key,
            active: testState.secrets.find(item => item.id === 'native-next')?.active,
            rotations: testState.rotations,
        }));
        assert.equal(afterReselect.connectedKey, 'native-next-test');
        assert.equal(afterReselect.active, true);
        assert.ok(afterReselect.rotations.some(item => item.id === 'native-next'));

        // Bind while a new site draft is open; the selected TT key must land on this draft and replace its stale form key.
        await page.locator('#custom_api_url_text').fill('https://draft-bound.invalid/v1/chat/completions');
        await page.locator('#custom_model_id').fill('draft-model');
        await page.evaluate(() => {
            testState.nativeModels ||= {};
            testState.nativeModels['https://draft-bound.invalid/v1'] = ['draft-model'];
        });
        await openNewSite(page);
        await page.locator('#aqs_name').fill('Draft bound');
        await page.locator('#aqs_url').fill('https://draft-bound.invalid/v1/chat/completions');
        await page.locator('#aqs_key').fill('stale-form-key');
        await page.locator('#aqs_model').fill('draft-model');
        await activate(page.locator('#aqs_bind_native_key'));
        await wait(page, () => document.querySelector('#aqs_native_key_target')?.textContent === 'https://draft-bound.invalid/v1');
        await page.locator('#aqs_native_key_select').selectOption('native-next');
        await page.locator('#aqs_name').fill('Draft bound (updated)');
        const rotationsBeforeEdit = await page.evaluate(() => testState.rotations.length);
        await activate(page.locator('#aqs_native_key_apply'));
        await wait(page, () => document.querySelector('#aqs_sync_feedback')?.textContent.includes('表单已变化'));
        assert.equal(await page.evaluate(() => testState.rotations.length), rotationsBeforeEdit);
        assert.equal(await page.locator('#aqs_name').inputValue(), 'Draft bound (updated)');
        assert.equal(await page.evaluate(() => testState.profiles.some(p => p.name === 'Draft bound')), false);

        await page.locator('#aqs_name').fill('Draft bound');
        await activate(page.locator('#aqs_bind_native_key'));
        await page.locator('#aqs_native_key_select').selectOption('native-next');
        await activate(page.locator('#aqs_native_key_apply'));
        await page.locator('#aqs_native_key_picker').waitFor({ state: 'hidden', ...timeout });
        await wait(page, () => testState.profiles.find(p => p.name === 'Draft bound')?.nativeKeyId === 'native-next');
        assert.equal(await page.locator('#aqs_key').inputValue(), '');
        assert.equal(await page.locator('#aqs_name').inputValue(), 'Draft bound');
        await activate(page.locator('#aqs_save'));
        await wait(page, () => document.querySelector('#aqs_form_title')?.textContent === '新增站点');
        assert.equal(await page.evaluate(() => testState.profiles.filter(p => p.name === 'Draft bound').length), 1);
        assert.deepEqual(await page.evaluate(() => {
            const p = testState.profiles.find(x => x.name === 'Draft bound');
            return [p.nativeKeyId, p.key, p.needsKey];
        }), ['native-next', '', false]);
        await page.locator('#aqs_embed_search input').fill('Beta');
        await switchAndWait(page, 'Beta', 3);
        await page.locator('#aqs_embed_search input').fill('Draft bound');
        await switchAndWait(page, 'Draft bound', 4);
        assert.equal(await page.evaluate(() => testState.connects.at(-1).key), 'native-next-test');

        await page.locator('#aqs_embed_search input').fill('');
        const renewedBoundCard = page.locator('#aqs_profile_list .aqs-card').filter({ has: page.locator('.aqs-card-name').getByText('bound.invalid', { exact: true }) });
        await activate(renewedBoundCard.getByRole('button', { name: '编辑' }));
        await page.locator('#aqs_url').fill('https://bound-renamed.invalid/v1');
        await activate(page.locator('#aqs_save'));
        await wait(page, () => testState.profiles.find(p => p.name === 'bound.invalid')?.url === 'https://bound-renamed.invalid/v1');
        assert.deepEqual(await page.evaluate(() => {
            const p = testState.profiles.find(x => x.name === 'bound.invalid');
            return [p.nativeKeyId, p.needsKey];
        }), ['', true]);
        const beforeBlockedUse = await page.evaluate(() => testState.connects.length);
        await activate(renewedBoundCard.getByRole('button', { name: '使用' }));
        await wait(page, () => testState.lastToast?.level === 'error');
        assert.equal(await page.evaluate(() => testState.connects.length), beforeBlockedUse);

        await page.locator('#aqs_auto_sync_native').uncheck();
        await page.locator('#custom_api_url_text').fill('https://disabled.invalid/v1');
        await key.fill('fixture-key-disabled');
        await activate(page.locator('#api_button_openai'));
        assert.equal(await page.evaluate(() => testState.profiles.some(p => p.name === 'disabled.invalid')), false);
    },
    async newSite(page) {
        await switchAndWait(page, 'Alpha', 1);
        await openNewSite(page);
        await activate(page.locator('#aqs_fill_current'));
        assert.equal(await page.locator('#aqs_url').inputValue(), initial[0].url);
        assert.equal(await page.locator('#aqs_model').inputValue(), initial[0].model);
        assert.equal(await page.locator('#aqs_key').inputValue(), '');
        await page.locator('#aqs_url').fill('https://new.invalid/v1/chat/completions');
        await page.locator('#aqs_key').fill('fixture-new');
        await activate(page.locator('#aqs_key_toggle'));
        assert.equal(await page.locator('#aqs_key').getAttribute('type'), 'text');
        await activate(page.locator('#aqs_save_use'));
        await wait(page, () => testState.connects.length === 2);
        assert.deepEqual(await page.evaluate(() => testState.connects[1]), { url: 'https://new.invalid/v1', key: 'fixture-new', model: 'model-a' });
        assert.equal(await page.locator('#aqs_key').getAttribute('type'), 'password');
        assert.equal(await page.evaluate(() => testState.profiles.find(p => p.url === 'https://new.invalid/v1').name), 'new.invalid');
    },
    async groupScroll(page) {
        const group = page.locator('#aqs_profile_list .aqs-group-head').first();
        const scroller = page.locator('.aqs-settings-scroll');
        await scroller.evaluate(el => { el.style.maxHeight = '110px'; });
        await group.scrollIntoViewIfNeeded();
        const before = await scroller.evaluate(el => el.scrollTop);
        assert.ok(before > 0);
        await activate(group);
        assert.equal(await group.getAttribute('aria-expanded'), 'false');
        await activate(group);
        assert.equal(await group.getAttribute('aria-expanded'), 'true');
        assert.equal(await scroller.evaluate(el => el.scrollTop), before);
    },
    async locateAndTheme(page, size) {
        await switchAndWait(page, 'Alpha', 1);
        const bar = page.locator('#aqs_embed_search input');
        await bar.fill('Beta');
        assert.equal(await page.locator('#aqs_api_embed .aqs-active').count(), 0);
        await activate(page.locator('#aqs_api_embed_locate'));
        assert.equal(await bar.inputValue(), '');
        assert.match(await page.locator('#aqs_api_embed .aqs-active').innerText(), /Alpha/);
        const group = page.locator('#aqs_api_embed .aqs-qp-group').filter({ hasText: '分组' });
        await activate(group);
        assert.equal(await group.getAttribute('aria-expanded'), 'false');
        assert.equal(await page.locator('#aqs_api_embed .aqs-active').count(), 0);
        await activate(page.locator('#aqs_api_embed_locate'));
        assert.equal(await group.getAttribute('aria-expanded'), 'true');
        assert.match(await page.locator('#aqs_api_embed [aria-current="true"]').innerText(), /Alpha/);
        await activate(page.locator('#aqs_api_embed_toggle'));
        await page.evaluate(() => { const host = document.querySelector('#rm_api_block'); host.replaceWith(host.cloneNode(false)); });
        await page.locator('#aqs_api_embed_toggle').waitFor(timeout);
        assert.equal(await page.locator('#aqs_api_embed_toggle').getAttribute('aria-expanded'), 'false');
        await activate(page.locator('#aqs_wand_btn'));
        await bounds(page, '#aqs_quick_panel', size.width, size.height);
        for (const palette of [
            { tint: 'rgba(97, 78, 64, 0.75)', text: 'rgb(240, 235, 230)' },
            { tint: 'rgb(245, 232, 222)', text: 'rgb(31, 26, 23)' },
            { tint: 'rgb(0, 0, 0)', text: 'rgb(223, 227, 233)' },
            { tint: 'rgba(255, 255, 255, 0.1)', text: 'rgb(223, 227, 233)' },
            { tint: 'transparent', text: 'rgb(223, 227, 233)' },
            { tint: '', text: 'rgb(223, 227, 233)' },
        ]) {
            // TT themes may scope variables to the body/drawer, while the wand floats outside body.
            await page.evaluate(({ tint, text }) => {
                document.documentElement.style.setProperty('--SmartThemeBlurTintColor', 'white');
                document.documentElement.style.setProperty('--SmartThemeBodyColor', '#e7ebef');
                const drawer = document.getElementById('rm_api_block');
                drawer.style.backgroundColor = tint;
                drawer.style.setProperty('--SmartThemeBlurTintColor', tint || 'transparent');
                drawer.style.setProperty('--SmartThemeBodyColor', text);
            }, palette);
            const appearance = await page.locator('#aqs_quick_panel').evaluate(el => {
                const canvas = document.createElement('canvas').getContext('2d');
                const rgba = value => {
                    canvas.clearRect(0, 0, 1, 1);
                    canvas.fillStyle = value;
                    canvas.fillRect(0, 0, 1, 1);
                    return [...canvas.getImageData(0, 0, 1, 1).data];
                };
                const luminance = c => c.slice(0, 3).map(x => x / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
                    .reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
                const ratio = (a, b) => {
                    const l = [luminance(a), luminance(b)].sort((x, y) => x - y);
                    return (l[1] + .05) / (l[0] + .05);
                };
                const style = getComputedStyle(el);
                const bg = rgba(style.backgroundColor);
                const input = el.querySelector('input');
                return {
                    bg, image: style.backgroundImage, blur: style.backdropFilter,
                    title: ratio(bg, rgba(style.color)),
                    model: ratio(bg, rgba(getComputedStyle(el.querySelector('.aqs-qp-model')).color)),
                    search: ratio(rgba(getComputedStyle(input).backgroundColor), rgba(getComputedStyle(input, '::placeholder').color)),
                };
            });
            assert.deepEqual(appearance.bg, [244, 248, 251, 255]);
            assert.equal(appearance.image, 'none');
            assert.equal(appearance.blur, 'none');
            assert.ok(appearance.title >= 4.5 && appearance.model >= 4.5 && appearance.search >= 4.5, JSON.stringify(appearance));
        }
        await activate(page.getByRole('button', { name: '关闭快切' }));
        const toggle = page.locator('#aqs_theme_toggle');
        await activate(toggle);
        for (const selector of ['.aqs-settings', '#aqs_api_embed', '#aqs_quick_panel']) {
            assert.equal(await page.locator(selector).getAttribute('data-aqs-theme'), 'dark');
        }
        await page.evaluate(() => {
            const host = document.querySelector('#rm_api_block');
            host.replaceWith(host.cloneNode(false));
        });
        await page.waitForSelector('#aqs_api_embed[data-aqs-theme="dark"]');
        await openNewSite(page);
        await page.locator('#aqs_url').fill('https://models.invalid/v1');
        await page.locator('#aqs_key').fill('fixture-own');
        await activate(page.locator('#aqs_fetch_models'));
        assert.equal(await page.locator('#aqs_model_modal').getAttribute('data-aqs-theme'), 'dark');
        await page.reload();
        await setup(page);
        assert.equal(await page.locator('.aqs-settings').getAttribute('data-aqs-theme'), 'dark');
        await activate(toggle);
        assert.equal(await page.locator('.aqs-settings').getAttribute('data-aqs-theme'), 'light');
    },
    async formatsAndSync(page) {
        const sharedUrl = 'https://shared-sync.invalid/v1';
        const addAndUse = async (name, apiFormat, key, model, expectedSource, count) => {
            const prior = await page.evaluate(() => ({ suppressed: testState.suppressedValidations, attempts: testState.validationAttempts }));
            await openNewSite(page);
            await page.locator('#aqs_name').fill(name);
            await page.locator('#aqs_url').fill(sharedUrl);
            await page.locator('#aqs_key').fill(key);
            await page.locator('#aqs_model').fill(model);
            await page.locator('#aqs_api_format').selectOption(apiFormat);
            await activate(page.locator('#aqs_save_use'));
            await wait(page, n => testState.connects.length === n, count);
            const state = await page.evaluate(() => ({ source: document.querySelector('#chat_completion_source').value, settings: testState.context.chatCompletionSettings, suppressed: testState.suppressedValidations, attempts: testState.validationAttempts }));
            assert.ok(state.attempts > prior.attempts);
            assert.ok(state.suppressed > prior.suppressed);
            assert.equal(state.source, expectedSource);
            assert.equal(state.settings.chat_completion_source, 'custom');
            assert.equal(state.settings.custom_api_format, apiFormat);
        };

        await addAndUse('Shared Chat', 'openai_compat', 'plugin-chat-key', 'chat-model', 'custom', 1);
        await openNewSite(page);
        await page.locator('#aqs_name').fill('Shared Claude');
        await page.locator('#aqs_url').fill(sharedUrl);
        await page.locator('#aqs_key').fill('native-claude-key');
        await page.locator('#aqs_model').fill('native-claude-model');
        await page.locator('#aqs_api_format').selectOption('claude_messages');
        await activate(page.locator('#aqs_save'));
        await wait(page, () => testState.profiles.some(p => p.name === 'Shared Claude'));
        await page.evaluate(() => {
            testState.nativeModelsByFormat = {
                'https://shared-sync.invalid/v1|claude_messages': ['native-claude-model'],
            };
        });
        await page.locator('#chat_completion_source').selectOption('custom_claude_messages');
        await page.locator('#custom_api_url_text').fill(sharedUrl);
        await page.locator('#custom_model_id').fill('native-claude-model');
        await page.locator('#api_key_custom').fill('native-claude-key');
        await activate(page.locator('#api_button_openai'));
        await wait(page, () => testState.connects.length === 2);
        await page.getByText(/已同步「Shared Claude」/).waitFor(timeout);
        await page.getByText(/模型已核对/).waitFor(timeout);
        const afterNativeSync = await page.evaluate(url => testState.profiles.filter(p => p.url === url), sharedUrl);
        assert.deepEqual(afterNativeSync.map(p => [p.apiFormat, p.key, p.nativeKeyId || '', p.model]).sort(), [
            ['claude_messages', '', 'native-written-1', 'native-claude-model'],
            ['openai_compat', 'plugin-chat-key', '', 'chat-model'],
        ]);
        const claudeLookup = await page.evaluate(() => testState.lookup.find(call => call.custom_api_format === 'claude_messages'));
        assert.equal(claudeLookup.chat_completion_source, 'custom');
        assert.equal(claudeLookup.custom_url, sharedUrl);
        assert.equal(claudeLookup.secret_id, 'native-written-1');
        assert.equal(Object.hasOwn(claudeLookup, 'reverse_proxy'), false);
        assert.equal(Object.hasOwn(claudeLookup, 'proxy_password'), false);
        assert.equal(Object.hasOwn(claudeLookup, 'custom_include_headers'), false);

        const remaining = [
            ['Responses shared', 'openai_responses', 'responses-key', 'responses-model', 'custom_openai_responses'],
            ['Gemini Generate', 'gemini_generate_content', 'gemini-generate-key', 'gemini-generate-model', 'custom_gemini_generate_content'],
            ['Gemini Interactions', 'gemini_interactions', 'gemini-interactions-key', 'gemini-interactions-model', 'custom_gemini_interactions'],
        ];
        let count = 2;
        for (const [name, format, key, model, source] of remaining) {
            await addAndUse(name, format, key, model, source, ++count);
        }
        const profiles = await page.evaluate(url => testState.profiles.filter(p => p.url === url), sharedUrl);
        assert.deepEqual(profiles.map(p => p.apiFormat).sort(), [
            'claude_messages', 'gemini_generate_content', 'gemini_interactions', 'openai_compat', 'openai_responses',
        ]);
        const formatLookups = await page.evaluate(url => testState.lookup.filter(call => call.custom_url === url), sharedUrl);
        assert.ok(formatLookups.some(call => call.custom_api_format === 'claude_messages' && call.secret_id === 'native-written-1'));
    },

    async largeLists(page, size) {
        await page.evaluate(() => {
            const profiles = Array.from({ length: 497 }, (_, n) => ({
                id: 'bulk-' + n, name: 'Bulk ' + n, url: 'https://bulk-' + n + '.invalid/v1', model: 'bulk-model',
            }));
            localStorage.setItem('aqs-regression-state', JSON.stringify({ profiles: [...testState.profiles, ...profiles] }));
        });
        await setup(page);
        assert.equal(await page.locator('#aqs_profile_list .aqs-card').count(), 500);
        assert.equal(await page.locator('#aqs_api_embed .aqs-quick-site').count(), 500);
        const alpha = page.locator('#aqs_profile_list .aqs-card').filter({ has: page.getByText('Alpha', { exact: true }) });
        await page.evaluate(() => {
            testState.delayLookup = true;
            testState.nativeModels = { 'https://alpha.invalid/v1': Array.from({ length: 2000 }, (_, n) => 'option-' + n) };
        });
        await openCardAction(page, alpha, '检查模型列表');
        await wait(page, () => typeof testState.releaseLookup === 'function');
        await activate(alpha.getByRole('button', { name: '编辑' }));
        const editor = alpha.locator('#aqs_name');
        await editor.selectText();
        const cdp = await page.context().newCDPSession(page);
        await editor.evaluate(input => {
            testState.editorNode = input;
            testState.compositionEnds = 0;
            input.addEventListener('compositionend', () => { testState.compositionEnds++; });
            testState.otherCard = [...document.querySelectorAll('.aqs-card')].find(card => card.querySelector('.aqs-card-name').textContent === 'Beta');
        });
        await cdp.send('Input.imeSetComposition', { text: '还在组词', selectionStart: 4, selectionEnd: 4 });
        await page.evaluate(() => {
            testState.statusStart = performance.now();
            testState.releaseLookup();
        });
        await wait(page, () => testState.profiles.find(p => p.id === 'alpha').lastCheck?.count === 2000);
        const preserved = await page.evaluate(() => ({
            editor: document.querySelector('#aqs_name') === testState.editorNode && testState.editorNode === document.activeElement,
            card: testState.otherCard.isConnected,
            compositionEnds: testState.compositionEnds,
            statusMs: Math.round(performance.now() - testState.statusStart),
        }));
        assert.equal(preserved.editor, true);
        assert.equal(preserved.card, true);
        assert.equal(preserved.compositionEnds, 0);
        assert.equal(await editor.inputValue(), '还在组词');
        await cdp.send('Input.insertText', { text: '完成组词' });
        assert.equal(await editor.inputValue(), '完成组词');
        assert.equal(await page.evaluate(() => testState.compositionEnds), 1);

        const search = page.locator('.aqs-settings-toolbar input');
        const searchMs = await search.evaluate(input => {
            const start = performance.now();
            input.focus();
            input.value = 'Bulk 49';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return Math.round(performance.now() - start);
        });
        assert.equal(await search.evaluate(el => document.activeElement === el), true);
        assert.equal(await editor.inputValue(), '完成组词');
        await search.fill('');
        await page.evaluate(() => { testState.delayLookup = false; });
        await openCardAction(page, alpha, '拉取勾选模型');
        await wait(page, () => document.querySelectorAll('.aqs-modal-item').length === 2001);
        await page.getByRole('searchbox', { name: '搜索模型' }).fill('option-1999');
        assert.equal(await page.locator('.aqs-modal-item:visible').count(), 1);
        await page.keyboard.press('Escape');
        console.log('Large lists ' + size.width + '×' + size.height + ': filter ' + searchMs + ' ms, status ' + preserved.statusMs + ' ms');
    },

    async connectionCheck(page) {
        await switchAndWait(page, 'Alpha', 1);
        const alpha = page.locator('#aqs_profile_list .aqs-card').filter({ hasText: 'Alpha' }).first();
        const before = await page.evaluate(() => ({ model: testState.profiles.find(p => p.name === 'Alpha').model, current: testState.context.chatCompletionSettings }));
        await openCardAction(page, alpha, '检查模型列表');
        await wait(page, () => testState.profiles.find(p => p.name === 'Alpha').lastCheck?.ok === true);
        assert.match(await alpha.innerText(), /28模型✓/);
        const after = await page.evaluate(() => ({ model: testState.profiles.find(p => p.name === 'Alpha').model, current: testState.context.chatCompletionSettings, connects: testState.connects.length }));
        assert.equal(after.model, before.model);
        assert.deepEqual(after.current, before.current);
        assert.equal(after.connects, 1);
        const check = await page.evaluate(() => testState.profiles.find(p => p.name === 'Alpha').lastCheck);
        assert.deepEqual(Object.keys(check).sort(), ['at', 'count', 'ok']);
        await page.evaluate(() => { testState.denyLookup = true; });
        await openCardAction(page, alpha, '检查模型列表');
        await wait(page, () => testState.profiles.find(p => p.name === 'Alpha').lastCheck?.ok === false);
        const failed = await page.evaluate(() => testState.profiles.find(p => p.name === 'Alpha').lastCheck);
        assert.deepEqual(Object.keys(failed).sort(), ['at', 'count', 'ok']);
        assert.equal(Object.hasOwn(failed, 'error'), false);
        assert.equal(await page.evaluate(() => testState.connects.length), 1);
    },
    async cardMenu(page, size) {
        const card = page.locator('#aqs_profile_list .aqs-card').filter({ has: page.getByText('Alpha', { exact: true }) });
        await activate(card.getByRole('button', { name: '编辑' }));
        await page.locator('#aqs_model').fill('model-a\nsecondary-model');
        await activate(page.locator('#aqs_save'));
        const trigger = card.getByRole('button', { name: '站点操作' });
        const menu = page.locator('.aqs-card-popover');
        // A short host scrollport must not clip the portaled action menu.
        await page.locator('.aqs-settings-scroll').evaluate(el => {
            el.style.maxBlockSize = '95px';
            el.scrollTop = el.scrollHeight;
        });
        await activate(trigger);
        const box = await bounds(page, '.aqs-card-popover', size.width, size.height);
        assert.ok(box.height > 95);
        assert.ok(await menu.evaluate(el => {
            const menuWidth = el.getBoundingClientRect().width;
            const longest = Math.max(...[...el.querySelectorAll('button')].map(button => {
                const icon = button.querySelector('i').getBoundingClientRect();
                const label = button.querySelector('span').getBoundingClientRect();
                return label.right - icon.left;
            }));
            return menuWidth - longest < 40;
        }));
        assert.equal(await menu.getByRole('button', { name: '切换模型' }).count(), 0);
        await page.keyboard.press('Escape');
        assert.equal(await menu.count(), 0);

        const toggle = page.locator('#aqs_theme_toggle');
        for (const theme of ['light', 'dark']) {
            if (theme === 'dark') await activate(toggle);
            await activate(trigger);
            for (const label of ['检查模型列表', '删除站点']) {
                const item = menu.getByRole('button', { name: label, exact: true });
                const contrast = () => item.evaluate(async el => {
                    const relativeLuminance = rgb => rgb.match(/\d+/g).slice(0, 3).map(Number)
                        .map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
                        .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
                    const style = getComputedStyle(el);
                    void style.backgroundColor;
                    await Promise.allSettled(el.getAnimations().map(animation => animation.finished));
                    const bg = style.backgroundColor === 'rgba(0, 0, 0, 0)' ? getComputedStyle(el.parentElement).backgroundColor : style.backgroundColor;
                    const values = [relativeLuminance(style.color), relativeLuminance(bg)].sort((a, b) => a - b);
                    return (values[1] + .05) / (values[0] + .05);
                });
                await page.mouse.move(0, 0);
                assert.ok(await contrast() >= 4.5);
                await item.hover();
                assert.ok(await contrast() >= 4.5);
                await page.mouse.down();
                assert.ok(await contrast() >= 4.5);
                await page.mouse.move(0, 0);
                await page.mouse.up();
            }
            await page.keyboard.press('Escape');
            assert.equal(await menu.count(), 0);
        }
    },
    async checkInvalidation(page) {
        await page.evaluate(() => { testState.delayLookup = true; });
        const alpha = page.locator('#aqs_profile_list .aqs-card').filter({ hasText: 'Alpha' }).first();
        await openCardAction(page, alpha, '检查模型列表');
        await wait(page, () => testState.lookup.length === 1);
        await activate(alpha.getByRole('button', { name: '编辑' }));
        await page.locator('#aqs_api_format').selectOption('openai_responses');
        await activate(page.locator('#aqs_save'));
        await wait(page, () => testState.aborted === true);
        const state = await page.evaluate(() => ({
            profile: testState.profiles.find(p => p.name === 'Alpha'),
            lookup: testState.lookup[0],
        }));
        assert.equal(state.profile.apiFormat, 'openai_responses');
        assert.equal(state.profile.lastCheck, null);
        assert.equal(state.lookup.chat_completion_source, 'custom');
        assert.equal(state.lookup.custom_api_format, 'openai_compat');
    },
    async unsupportedFormat(page) {
        await switchAndWait(page, 'Alpha', 1);
        const alpha = page.locator('#aqs_profile_list .aqs-card').filter({ hasText: 'Alpha' }).first();
        await activate(alpha.getByRole('button', { name: '编辑' }));
        await page.locator('#aqs_api_format').selectOption('openai_responses');
        await page.evaluate(() => document.querySelector('#chat_completion_source option[value="custom_openai_responses"]')?.remove());
        const before = await page.evaluate(() => ({ connects: testState.connects.length, writes: testState.nextId, source: testState.context.chatCompletionSettings.chat_completion_source, format: testState.context.chatCompletionSettings.custom_api_format }));
        await activate(page.locator('#aqs_save_use'));
        await wait(page, () => testState.lastToast?.level === 'error');
        const after = await page.evaluate(() => ({ connects: testState.connects.length, writes: testState.nextId, source: testState.context.chatCompletionSettings.chat_completion_source, format: testState.context.chatCompletionSettings.custom_api_format }));
        assert.deepEqual(after, before);
        assert.equal(await page.evaluate(() => testState.profiles.find(p => p.name === 'Alpha').apiFormat), 'openai_responses');
    },
    async boundKeyHint(page) {
        await switchAndWait(page, 'Alpha', 1);
        await page.evaluate(() => {
            testState.secrets.push({ id: 'saved', value: 'hidden', label: '站点密钥', active: false });
            const profile = testState.profiles.find(p => p.name === 'Alpha');
            profile.key = '';
            profile.nativeKeyId = 'saved';
            profile.needsKey = false;
        });
        await page.locator('#aqs_api_embed').getByRole('button', { name: 'Alpha model-a', exact: true }).click();
        await page.locator('#aqs_profile_list .aqs-card').filter({ hasText: 'Alpha' }).getByRole('button', { name: '编辑' }).click();
        await wait(page, () => document.querySelector('#aqs_key_toggle')?.disabled === true);
        assert.match(await page.locator('#aqs_form_hint').innerText(), /明文不可读/);
        assert.equal(await page.locator('#aqs_key').inputValue(), '');
        await page.locator('#aqs_key').fill('replacement-key');
        assert.equal(await page.locator('#aqs_key_toggle').isDisabled(), false);
        await activate(page.locator('#aqs_key_toggle'));
        assert.equal(await page.locator('#aqs_key').getAttribute('type'), 'text');
        await page.locator('#aqs_key').fill('');
        assert.equal(await page.locator('#aqs_key').getAttribute('type'), 'password');
        assert.equal(await page.locator('#aqs_key_toggle').isDisabled(), true);
        await page.locator('#aqs_url').fill('https://unbound.invalid/v1');
        const discard = page.waitForEvent('dialog').then(dialog => dialog.accept());
        await activate(page.locator('#aqs_cancel_edit'));
        await discard;
        await page.locator('#aqs_profile_list .aqs-card').filter({ hasText: 'Alpha' }).getByRole('button', { name: '编辑' }).click();
        assert.equal(await page.locator('#aqs_url').inputValue(), 'https://alpha.invalid/v1');
        assert.equal(await page.locator('#aqs_key_toggle').isDisabled(), true);
        await page.locator('#aqs_url').fill('https://unbound.invalid/v1');
        await activate(page.locator('#aqs_save'));
        await wait(page, () => testState.profiles.find(p => p.name === 'Alpha').url === 'https://unbound.invalid/v1');
        assert.equal(await page.evaluate(() => testState.profiles.find(p => p.name === 'Alpha').nativeKeyId), '');
    },
    async vertexSwitching(page) {
        // 1) Create Vertex AI (Service Account) profile via UI form
        await openNewSite(page);
        await page.locator('#aqs_source').selectOption('vertexai');
        assert.equal(await page.locator('#aqs_url_field').isVisible(), false);
        assert.equal(await page.locator('#aqs_key_field').isVisible(), false);
        assert.equal(await page.locator('#aqs_vertexai_sa_hint').isVisible(), true);
        await page.locator('#aqs_name').fill('Vertex SA Pro');
        await page.locator('#aqs_vertexai_region').fill('global');
        await page.locator('#aqs_model').fill('gemini-2.5-pro');
        await activate(page.locator('#aqs_save'));
        await wait(page, () => testState.profiles.some(p => p.name === 'Vertex SA Pro' && p.source === 'vertexai'));

        // 2) Create Vertex AI (Express Mode) profile via UI form
        await openNewSite(page);
        await page.locator('#aqs_source').selectOption('vertexai');
        await page.locator('#aqs_vertexai_auth_mode').selectOption('express');
        assert.equal(await page.locator('#aqs_key_field').isVisible(), true);
        await page.locator('#aqs_name').fill('Vertex Express Flash');
        await page.locator('#aqs_key').fill('AQ.Ab8TestExpressKey');
        await page.locator('#aqs_vertexai_region').fill('us-central1');
        await activate(page.locator('#aqs_fetch_models'));
        await activate(page.getByRole('checkbox', { name: 'gemini-2.5-flash', exact: true }));
        await activate(page.getByRole('button', { name: '设为默认：gemini-2.5-flash', exact: true }));
        await activate(page.getByRole('button', { name: /^确认更新/ }));
        assert.equal(await page.locator('#aqs_model').inputValue(), 'gemini-2.5-flash');
        await activate(page.locator('#aqs_save'));
        await wait(page, () => testState.profiles.some(p => p.name === 'Vertex Express Flash' && p.authMode === 'express'));

        // Verify badges are rendered
        assert.ok(await page.locator('#aqs_profile_list .aqs-card', { hasText: 'Vertex SA Pro' }).locator('.aqs-source-badge').innerText() === 'Vertex·JSON');
        assert.ok(await page.locator('#aqs_profile_list .aqs-card', { hasText: 'Vertex Express Flash' }).locator('.aqs-source-badge').innerText() === 'Vertex·Key');

        // 3) Switch to Vertex SA Pro -> custom model option created, SA JSON untouched, no Express key written
        const saCard = page.locator('#aqs_profile_list .aqs-card', { hasText: 'Vertex SA Pro' });
        await openCardAction(page, saCard, '拉取勾选模型');
        assert.equal(await page.getByRole('checkbox', { name: 'gemini-2.5-pro', exact: true }).isChecked(), true);
        await activate(page.getByRole('checkbox', { name: 'gemini-2.5-flash', exact: true }));
        await activate(page.getByRole('button', { name: /^确认更新/ }));
        assert.deepEqual(await page.evaluate(() => testState.profiles.find(p => p.name === 'Vertex SA Pro').models),
            ['gemini-2.5-pro', 'gemini-2.5-flash']);
        await activate(saCard.getByRole('button', { name: '使用' }));
        await wait(page, () => testState.context.chatCompletionSettings.chat_completion_source === 'vertexai'
            && testState.context.chatCompletionSettings.vertexai_model === 'gemini-2.5-pro');
        assert.deepEqual(await page.evaluate(() => ({
            auth: testState.context.chatCompletionSettings.vertexai_auth_mode,
            domAuth: $('#vertexai_auth_mode').val(),
            region: testState.context.chatCompletionSettings.vertexai_region,
            sa: testState.vertexServiceAccountJson,
            vk: testState.vertexApiKey,
        })), {
            auth: 'full',
            domAuth: 'full',
            region: 'global',
            sa: '{"type":"service_account","project_id":"fixture-sa"}',
            vk: '',
        });

        // 4) Switch to Vertex Express Flash -> writes api_key_vertexai, SA JSON still untouched
        const expressCard = page.locator('#aqs_profile_list .aqs-card', { hasText: 'Vertex Express Flash' });
        await activate(expressCard.getByRole('button', { name: '使用' }));
        await wait(page, () => testState.vertexApiKey === 'AQ.Ab8TestExpressKey'
            && testState.context.chatCompletionSettings.vertexai_model === 'gemini-2.5-flash');
        assert.equal(await page.evaluate(() => testState.vertexServiceAccountJson), '{"type":"service_account","project_id":"fixture-sa"}');

        // 5) Switch back to Custom (Alpha) and reload -> all profiles & SA JSON preserved
        await page.locator('#aqs_embed_search input').fill('Alpha');
        const beforeCustom = await page.evaluate(() => testState.connects.length);
        await switchAndWait(page, 'Alpha', beforeCustom + 1);
        assert.equal(await page.evaluate(() => testState.vertexServiceAccountJson), '{"type":"service_account","project_id":"fixture-sa"}');
        await page.reload();
        await setup(page);
        assert.deepEqual(await page.evaluate(() => ({
            saProfile: testState.profiles.find(p => p.name === 'Vertex SA Pro')?.authMode,
            exProfile: testState.profiles.find(p => p.name === 'Vertex Express Flash')?.key,
            saJson: testState.vertexServiceAccountJson,
        })), {
            saProfile: 'full',
            exProfile: 'AQ.Ab8TestExpressKey',
            saJson: '{"type":"service_account","project_id":"fixture-sa"}',
        });
    },
    async embedToggleAndSettingsFill(page, size) {
        // 1) #aqs_api_embed_toggle keeps the same right-aligned coordinates when collapsed & expanded
        const embed = page.locator('#aqs_api_embed');
        const toggle = page.locator('#aqs_api_embed_toggle');
        const embedTitle = page.locator('#aqs_api_embed_title');
        await toggle.waitFor(timeout);
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        assert.equal(await embedTitle.isVisible(), false);
        const expandedBox = await toggle.boundingBox();
        assert.ok(expandedBox);

        await activate(toggle);
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        assert.equal(await page.locator('#aqs_embed_search input').isVisible(), false);
        assert.equal(await embedTitle.isVisible(), true);
        const collapsedBox = await toggle.boundingBox();
        assert.ok(collapsedBox);
        assert.ok(Math.abs(collapsedBox.x - expandedBox.x) <= 1, `toggle x shifted: ${expandedBox.x} -> ${collapsedBox.x}`);
        assert.ok(Math.abs(collapsedBox.y - expandedBox.y) <= 1, `toggle y shifted: ${expandedBox.y} -> ${collapsedBox.y}`);
        assert.ok(Math.abs(collapsedBox.width - expandedBox.width) <= 1);
        assert.ok(Math.abs(collapsedBox.height - expandedBox.height) <= 1);

        // Narrow 240px collapsed bar stays single-row with zero horizontal overflow
        await embed.evaluate(el => { el.style.width = '240px'; });
        assert.equal(await embed.evaluate(el => el.scrollWidth <= el.clientWidth), true);
        await embed.evaluate(el => { el.style.width = ''; });

        await activate(toggle);
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        assert.equal(await embedTitle.isVisible(), false);
        const reexpandedBox = await toggle.boundingBox();
        assert.ok(Math.abs(reexpandedBox.x - expandedBox.x) <= 1);
        assert.ok(Math.abs(reexpandedBox.y - expandedBox.y) <= 1);

        // 2) #aqs_settings has extension_container and fills solo detail scroll pane without capping tall content
        const settingsRoot = page.locator('#aqs_settings.extension_container.aqs-settings');
        assert.equal(await settingsRoot.count(), 1);
        await page.evaluate(() => {
            const container = document.getElementById('extensions_settings2');
            const host = document.createElement('div');
            host.id = 'test_detail_host';
            host.style.cssText = 'height: 760px; overflow-y: auto; padding: 12px; box-sizing: border-box;';
            container.replaceWith(host);
            host.append(container);
            window.dispatchEvent(new Event('resize'));
        });
        await wait(page, () => {
            const el = document.getElementById('aqs_settings');
            return el && el.getBoundingClientRect().height >= 720;
        });
        assert.equal(await page.evaluate(() => {
            const host = document.getElementById('test_detail_host');
            return host.scrollHeight <= host.clientHeight + 1;
        }), true);

        // Modern UI fixes the active inner drawer to its natural height by default.
        await page.evaluate(() => {
            const style = document.createElement('style');
            style.textContent = '.th-modern-extension-drawer-active { flex: 0 0 auto !important; }';
            document.head.append(style);
            document.querySelector('#aqs_settings > .inline-drawer').classList.add('th-modern-extension-drawer-active');
        });
        assert.equal(await page.evaluate(() => {
            const root = document.getElementById('aqs_settings').getBoundingClientRect();
            const drawer = document.querySelector('#aqs_settings > .inline-drawer').getBoundingClientRect();
            return Math.abs(root.bottom - drawer.bottom) < 2;
        }), true);

        // A sidebar-style detail pane can clip overflow and contain unrelated drawers.
        await page.evaluate(() => {
            const host = document.getElementById('test_detail_host');
            host.style.overflowY = 'hidden';
            const sidebar = document.createElement('div');
            sidebar.className = 'extension_container';
            sidebar.style.height = '20px';
            host.prepend(sidebar);
            window.dispatchEvent(new Event('resize'));
        });
        await wait(page, () => {
            const root = document.getElementById('aqs_settings');
            return root.getBoundingClientRect().height >= 700 && root.style.getPropertyValue('--aqs-settings-min-h');
        });

        // Collapsed drawer must NOT keep stretched height
        await page.evaluate(() => {
            const content = document.querySelector('#aqs_settings > .inline-drawer > .inline-drawer-content');
            content.style.display = 'none';
            window.dispatchEvent(new Event('resize'));
        });
        await wait(page, () => {
            const el = document.getElementById('aqs_settings');
            return el && el.getBoundingClientRect().height < 80;
        });

        // Stacked drawer with another visible extension must NOT stretch
        await page.evaluate(() => {
            const content = document.querySelector('#aqs_settings > .inline-drawer > .inline-drawer-content');
            content.style.display = 'block';
            const sibling = document.createElement('div');
            sibling.id = 'test_sibling_ext';
            sibling.className = 'extension_container';
            sibling.innerHTML = '<div class="inline-drawer" style="height:40px">Other</div>';
            document.getElementById('extensions_settings2').append(sibling);
            window.dispatchEvent(new Event('resize'));
        });
        await wait(page, () => {
            const el = document.getElementById('aqs_settings');
            return el && el.getBoundingClientRect().height > 100 && el.getBoundingClientRect().height < 700;
        });

        // Tall solo content must expand past host height without any height cap
        await page.evaluate(() => {
            document.getElementById('test_sibling_ext')?.remove();
            const probe = document.createElement('div');
            probe.id = 'test_tall_probe';
            probe.style.height = '920px';
            document.getElementById('aqs_profile_list').append(probe);
            window.dispatchEvent(new Event('resize'));
        });
        await wait(page, () => {
            const el = document.getElementById('aqs_settings');
            return el && el.getBoundingClientRect().height > 900;
        });

        // Wheel input over the editor must reach the outer detail pane when the
        // settings list grows with its contents instead of scrolling itself.
        await page.evaluate(() => {
            document.getElementById('test_tall_probe').remove();
            const host = document.getElementById('test_detail_host');
            host.style.height = '300px';
            host.style.overflowY = 'auto';
            host.scrollTop = 0;
        });
        await page.locator('#aqs_add_btn').click();
        await page.locator('#aqs_form_title').hover();
        await page.mouse.wheel(0, 200);
        await wait(page, () => document.getElementById('test_detail_host').scrollTop > 0);
        void size;
    },
};

async function main() {
    const roundsEnv = process.env.AQS_ROUNDS;
    const selected = process.env.AQS_SCENARIO;
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const devices = [
        { name: 'Pad 5 portrait', size: { width: 800, height: 1280 }, touch: true, scale: 2 },
        { name: 'Pad 5 landscape', size: { width: 1280, height: 800 }, touch: true, scale: 2 },
        { name: 'Android phone', size: { width: 390, height: 844 }, touch: true, scale: 2 },
        { name: 'Desktop', size: { width: 1440, height: 900 }, touch: false, scale: 1 },
    ];
    const themes = [
        { name: 'Light', text: 'rgb(26, 30, 37)', background: 'rgb(250, 249, 247)', accent: '#1e528c' },
        { name: 'Dark', text: 'rgb(231, 235, 239)', background: 'rgb(31, 36, 46)', accent: '#91bdff' },
        { name: 'OLED', text: 'rgb(234, 237, 242)', background: 'rgb(0, 0, 0)', accent: '#99cfaf' },
    ];
    const entries = Object.entries(scenarios).filter(([name]) => !selected || selected === name);
    if (!entries.length) throw new Error('No regression scenarios match AQS_SCENARIO=' + selected);
    const matrix = entries.flatMap(([name, scenario]) => themes.flatMap(theme => devices.map(device => ({ name, scenario, theme, device }))));
    const requestedRounds = roundsEnv == null ? matrix.length : Math.max(1, Math.floor(Number(roundsEnv) || matrix.length));
    const cases = matrix.slice(0, Math.min(requestedRounds, matrix.length));
    const totals = { scenarios: {}, devices: {}, themes: {}, total: cases.length };
    try {
        for (let i = 0; i < cases.length; i++) {
            const { name, scenario, theme, device } = cases[i];
            const size = device.size;
            const context = await browser.newContext({ viewport: size, hasTouch: device.touch, isMobile: device.touch, deviceScaleFactor: device.scale });
            const errors = [];
            try {
                await context.route('http://fixture.invalid/**', route => {
                    const url = new URL(route.request().url());
                    if (url.pathname === '/scripts/secrets.js') return route.fulfill({
                        contentType: 'text/javascript',
                    body: `export const SECRET_KEYS = { CUSTOM: 'api_key_custom', VERTEXAI: 'api_key_vertexai', VERTEXAI_SERVICE_ACCOUNT: 'vertexai_service_account_json' };
                    export async function writeSecret(key, value) {
                        const response = await fetch('/api/secrets/write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, value }) });
                        if (!response.ok) throw new Error('Could not write secret');
                        testState.secretStateRefreshes++;
                        testState.context.eventSource.emit('secret_written', key);
                    }
                    export async function readSecretState() { testState.secretStateRefreshes++; }
                    export async function rotateSecret(key, id) {
                        const response = await fetch('/api/secrets/rotate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, id }) });
                        if (!response.ok) throw new Error('Could not switch API key');
                        await fetch('/api/secrets/read', { method: 'POST' });
                        testState.secretStateRefreshes++;
                        window.$('#main_api').trigger('change');
                        testState.context.eventSource.emit('secret_rotated', key);
                    }`,
                    });
                    if (url.pathname === '/script.js') return route.fulfill({ contentType: 'text/javascript', body: `export async function withConnectionValidationSuspended(_, callback) { testState.suspended++; try { return await callback(); } finally { testState.suspended--; } }` });
                    return route.fulfill({ contentType: 'text/html', body: fixture });
                });
                const page = await context.newPage();
                page.on('pageerror', (error) => errors.push(error.message));
                await setup(page);
                await page.evaluate(({ text, background, accent }) => {
                    document.documentElement.style.setProperty('--SmartThemeBodyColor', text);
                    document.documentElement.style.setProperty('--SmartThemeBlurTintColor', background);
                    document.documentElement.style.setProperty('--SmartThemeFastUIBGColor', background);
                    document.documentElement.style.setProperty('--SmartThemeQuoteColor', accent);
                }, theme);
                const themeColor = await page.locator('#aqs_api_embed .aqs-qp-item').first().evaluate(el => getComputedStyle(el).color);
                assert.equal(themeColor, 'rgb(11, 49, 71)');
                const alternate = device.touch ? { width: size.height, height: size.width } : { width: 1024, height: 768 };
                await scenario(page, size, alternate, device.touch);
                assert.deepEqual(errors, []);
                totals.themes[theme.name] = (totals.themes[theme.name] || 0) + 1;
                totals.devices[device.name] = (totals.devices[device.name] || 0) + 1;
                totals.scenarios[name] = (totals.scenarios[name] || 0) + 1;
                if ((i + 1) % 12 === 0 || i + 1 === cases.length) console.log(`PASS ${i + 1}/${cases.length}`);
            } catch (error) {
                console.error(`FAIL ${i + 1}/${cases.length}: ${name} ${theme.name} ${device.name} ${size.width}×${size.height}`);
                throw error;
            } finally { await context.close(); }
        }
        console.log(JSON.stringify(totals));
    } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
