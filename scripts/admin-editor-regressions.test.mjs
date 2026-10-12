import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
process.env.NODE_ENV = 'test';
const root = fileURLToPath(new URL('../', import.meta.url));
const projectRequire = createRequire(path.join(root, 'package.json'));
const ts = projectRequire('typescript');
const runtimeRequire = projectRequire;
const React = runtimeRequire('react');
const { create: rawCreate, act } = runtimeRequire('react-test-renderer');
const renderers = [];
const create = element => { const renderer = rawCreate(element); renderers.push(renderer); return renderer; };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const cache = new Map();
const translate = (key) => key;
const stubCache = new Map();
function stub(name) {
    if (!stubCache.has(name))
        stubCache.set(name, props => React.createElement('stub-' + name, props));
    return stubCache.get(name);
}
// Load real components with controlled network/storage and unrelated child panels.
function load(filename) {
    filename = path.normalize(filename);
    if (cache.has(filename))
        return cache.get(filename).exports;
    let text = fs.readFileSync(filename, 'utf8');
    if (filename.endsWith('MapUploader.tsx'))
        text += '\nexport { MapUploadCell };';
    if (filename.endsWith('TournamentForm.tsx'))
        text += '\nexport { roundToMeta, roundWithMetaToOutput };';
    const out = ts.transpileModule(text, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const mod = { exports: {} };
    cache.set(filename, mod);
    function localRequire(spec) {
        if (spec === 'react' || spec === 'react/jsx-runtime')
            return runtimeRequire(spec);
        if (spec === 'next/link')
            return { __esModule: true, default: props => React.createElement('a', props) };
        let target;
        if (spec.startsWith('@/'))
            target = path.join(root, 'src', spec.slice(2));
        else if (spec.startsWith('@data/'))
            target = path.join(root, 'data', spec.slice(6));
        else if (spec.startsWith('.'))
            target = path.resolve(path.dirname(filename), spec);
        else
            return projectRequire(spec);
        if (target === path.join(root, 'src/lib/i18n'))
            return { useT: () => translate };
        if (target === path.join(root, 'src/generated/tournaments'))
            return { tournaments: [] };
        if (target.includes(path.join('src', 'components'))) {
            const name = path.basename(target).replace(/\.(tsx?|jsx?)$/, '');
            if (name === 'MapSlotEditor')
                return { ...load(path.join(root, 'src/lib/realTypeCatalog.ts')), MapSlotEditor: stub(name) };
            if (!['TournamentForm', 'useAdminDrafts'].includes(name))
                return { [name]: stub(name) };
        }
        const found = [target, target + '.ts', target + '.tsx', target + '.js', target + '.json'].find(p => fs.existsSync(p) && fs.statSync(p).isFile());
        if (!found)
            throw new Error('Missing ' + target + ' from ' + filename);
        if (found.endsWith('.json') || found.endsWith('.js'))
            return projectRequire(found);
        return load(found);
    }
    new Function('require', 'module', 'exports', '__filename', '__dirname', out)(localRequire, mod, mod.exports, filename, path.dirname(filename));
    return mod.exports;
}
const memory = new Map();
const storage = { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: k => memory.delete(k) };
globalThis.localStorage = storage;
globalThis.confirm = () => true;
globalThis.alert = msg => { throw new Error('Unexpected alert: ' + msg); };
globalThis.window = { localStorage: storage, confirm, alert, setTimeout, clearTimeout, setInterval, clearInterval, addEventListener() { }, removeEventListener() { } };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { async request(key, opts, fn) { await Promise.resolve(); return fn({ name: key }); } } } });
const makeTournament = () => ({ id: 'review-cup', name: 'Review Cup', abbreviation: 'RC', keyCount: 4, year: 2026, rounds: [{ id: 'round-1', name: 'Final', abbreviation: 'F', order: 1, difficulty: { min: 10, max: 10, average: 10 }, typeDifficulties: { RC: { rf: 10 } }, maps: [{ slot: 'RC1', type: 'RC', realType: 'SS', name: 'original', difficulty: 10 }] }] });
let remote = makeTournament();
let remoteSha = 'sha-1';
let writes = [];
let gate = null;
const res = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => structuredClone(body) });
globalThis.fetch = async (url, options = {}) => {
    const method = options.method ?? 'GET';
    if (url === '/api/auth/me')
        return res(200, { user: { uid: 'test-owner', username: 'test-owner', role: 'owner' } });
    if (url === '/api/tournaments' && method === 'GET')
        return res(200, [{ id: remote.id, sha: remoteSha }]);
    if (url === '/api/tournaments/review-cup' && method === 'GET')
        return res(200, { tournament: remote, sha: remoteSha });
    if (url === '/api/tournaments/review-cup' && method === 'PUT') {
        const body = JSON.parse(options.body);
        writes.push(body);
        if (body.sha !== remoteSha)
            return res(409, { code: 'EDIT_CONFLICT', error: 'stale sha' });
        if (gate)
            await gate;
        remote = body.tournament;
        remoteSha = 'sha-' + (writes.length + 1);
        return res(200, { success: true, sha: remoteSha });
    }
    if (url === '/api/tournaments' && method === 'POST') {
        const tournament = JSON.parse(options.body);
        writes.push({ tournament });
        if (gate)
            await gate;
        remote = tournament;
        remoteSha = 'sha-created';
        return res(200, { success: true, sha: remoteSha });
    }
    throw new Error('Unexpected request ' + method + ' ' + url);
};
const AdminPage = load(path.join(root, 'src/app/admin/page.tsx')).default;
const form = load(path.join(root, 'src/components/admin/TournamentForm.tsx'));
const draftKey = 'osumania-ladder:tournament-draft:v3:edit:review-cup';
const click = (renderer, label) => act(async () => { await button(renderer, label).props.onClick(); });
const submit = renderer => act(async () => { await preview(renderer).onSubmit(); });
async function startPendingSave(renderer) {
    let release, pending;
    gate = new Promise(resolve => { release = resolve; });
    await act(async () => { pending = preview(renderer).onSubmit(); });
    return async () => {
        await act(async () => { release(); await pending; });
        gate = null;
    };
}
function storeDraft(tournament, version = 3, baseSha = 'sha-1') {
    storage.setItem(draftKey.replace(':v3:', ':v' + version + ':'), JSON.stringify({
        version, mode: 'edit', tournamentId: tournament.id, savedAt: Date.now(),
        tournament, rounds: tournament.rounds.map(form.roundToMeta), step: 1, baseSha,
        ...(version === 3 ? { baseline: makeTournament() } : {}),
    }));
}
function button(renderer, label) { return renderer.root.findAllByType('button').find(b => b.children.join('') === label); }
function preview(renderer) { return renderer.root.findByType('stub-JsonPreview').props; }
function name(renderer) { return preview(renderer).tournament.rounds[0].maps[0].name; }
async function editName(renderer, value) { await act(async () => { const node = renderer.root.findByType('stub-RoundEditor'); node.props.onChange({ ...node.props.round, _maps: node.props.round._maps.map((m, i) => i === 0 ? { ...m, name: value } : m) }); }); }
async function openEditor() { let renderer; await act(async () => { renderer = create(React.createElement(AdminPage)); }); await act(async () => { button(renderer, 'admin.tab.manage').props.onClick(); }); await act(async () => { await button(renderer, 'admin.list.edit').props.onClick(); }); return renderer; }
test.beforeEach(() => {
    memory.clear();
    remote = makeTournament();
    remoteSha = 'sha-1';
    writes = [];
    gate = null;
});
test('pending input rebases onto a server merge and survives leaving and reopening', async () => {
    const renderer = await openEditor();
    await editName(renderer, 'submitted-title');
    remote.rounds[0].maps[0].beatmapId = 12345;
    remoteSha = 'sha-2';
    const finish = await startPendingSave(renderer);
    await editName(renderer, 'after-submit');
    await finish();
    assert.equal(writes.length, 2);
    assert.equal(name(renderer), 'after-submit');
    assert.equal(preview(renderer).tournament.rounds[0].maps[0].beatmapId, 12345);
    await editName(renderer, 'after-rebase');
    await click(renderer, 'admin.tab.manage');
    const draft = JSON.parse(storage.getItem(draftKey));
    assert.equal(draft.baseSha, remoteSha);
    assert.deepEqual(draft.baseline, remote);
    await click(renderer, 'admin.list.edit');
    assert.equal(name(renderer), 'after-rebase');
    await submit(renderer);
    assert.equal(remote.rounds[0].maps[0].name, 'after-rebase');
    assert.equal(remote.rounds[0].maps[0].beatmapId, 12345);
});
for (const sha of ['sha-1', null]) {
    test('v2 draft without a baseline cannot auto-merge (SHA: ' + sha + ')', async () => {
        const draft = makeTournament();
        draft.rounds[0].maps[0].name = 'old-draft';
        storeDraft(draft, 2, sha);
        remote.rounds[0].maps[0].difficulty = 12;
        remoteSha = 'sha-2';
        const renderer = await openEditor();
        assert.equal(name(renderer), 'old-draft');
        await submit(renderer);
        assert.equal(writes.length, sha ? 1 : 0);
        assert.equal(remote.rounds[0].maps[0].difficulty, 12);
        assert.equal(preview(renderer).submitStatus.type, 'error');
        assert.equal(preview(renderer).submitStatus.conflict, sha ? true : undefined);
    });
}
test('a late save response does not replace a newly selected editor', async () => {
    const renderer = await openEditor();
    await editName(renderer, 'saved-in-background');
    const finish = await startPendingSave(renderer);
    await click(renderer, 'admin.editing.cancel');
    assert.equal(preview(renderer).tournament, null);
    await finish();
    assert.equal(preview(renderer).tournament, null);
    assert.equal(preview(renderer).isEditing, false);
    assert.equal(remote.rounds[0].maps[0].name, 'saved-in-background');
});
test('a restored draft stays dirty when opened after an earlier successful save', async () => {
    const renderer = await openEditor();
    await submit(renderer);
    await click(renderer, 'admin.tab.manage');
    const draft = structuredClone(remote);
    draft.rounds[0].maps[0].name = 'next-draft';
    storeDraft(draft, 3, remoteSha);
    await click(renderer, 'admin.list.edit');
    assert.equal(name(renderer), 'next-draft');
    await click(renderer, 'admin.tab.manage');
    const persisted = JSON.parse(storage.getItem(draftKey));
    assert.equal(persisted.rounds[0]._maps[0].name, 'next-draft');
});
test('summary fallback honors exclusions; explicit summary and round-wide clear stay intact', () => {
    const round = makeTournament().rounds[0];
    round.maps.push({ ...round.maps[0], slot: 'RC2', difficulty: 25, excludeFromDifficulty: true });
    const meta = form.roundToMeta(round);
    assert.deepEqual(form.roundWithMetaToOutput(meta).difficulty, { min: 10, max: 10, average: 10 });
    meta._diffMode = 'perMap';
    meta._maps.forEach(m => { m.excludeFromDifficulty = true; });
    assert.deepEqual(form.roundWithMetaToOutput(meta).difficulty, { min: 0, max: 0, average: 0 });
    meta._diffMode = 'summary';
    meta._typeDiffs.rcMin = 8;
    meta._typeDiffs.rcMax = 15;
    meta._typeDiffs.rc = 11;
    assert.deepEqual(form.roundWithMetaToOutput(meta).difficulty, { min: 8, max: 15, average: 11 });
    meta._mapDifficultiesCleared = true;
    meta._maps.forEach(m => { delete m.difficulty; delete m.difficultyLn; });
    const cleared = form.roundWithMetaToOutput(meta);
    assert.deepEqual(cleared.difficulty, round.difficulty);
    assert.ok(cleared.maps.every(m => m.difficulty === undefined && m.difficultyLn === undefined));
});
for (const prefix of ['TB', 'EX']) {
    test(prefix + ' slots reuse a gap without duplicate names', async () => {
        const { RoundEditor } = load(path.join(root, 'src/components/admin/RoundEditor.tsx'));
        const round = makeTournament().rounds[0];
        round.maps = [1, 2, 3].map(n => ({
            ...round.maps[0], type: prefix, slot: prefix === 'TB' && n === 1 ? 'TB' : prefix + n,
        }));
        let latest = form.roundToMeta(round);
        function Harness() {
            const [value, setValue] = React.useState(latest);
            latest = value;
            return React.createElement(RoundEditor, { round: value, index: 0, onChange: setValue, onRemove() { } });
        }
        let renderer;
        await act(async () => { renderer = create(React.createElement(Harness)); });
        await act(async () => renderer.root.findAllByType('stub-MapSlotEditor')[1].props.onRemove());
        if (prefix === 'EX') {
            await act(async () => {
                renderer.root.findByProps({ placeholder: 'round.custom.placeholder' }).props.onChange({ target: { value: 'EX' } });
            });
            await click(renderer, 'round.custom.add');
        }
        else
            await click(renderer, '+' + prefix);
        assert.deepEqual(latest._maps.map(m => m.slot), [prefix === 'TB' ? 'TB' : prefix + '1', prefix + '3', prefix + '2']);
    });
}
test.afterEach(async () => {
    for (const renderer of renderers.splice(0))
        await act(async () => renderer.unmount());
});
test('save preserves pending input and the next save clears the draft', async () => {
    let renderer = await openEditor();
    await editName(renderer, 'first-save');
    await act(async () => { await preview(renderer).onSubmit(); });
    assert.equal(remote.rounds[0].maps[0].name, 'first-save');
    await editName(renderer, 'submitted-second');
    let release;
    gate = new Promise(r => release = r);
    let pending;
    await act(async () => { pending = preview(renderer).onSubmit(); });
    await editName(renderer, 'typed-while-saving');
    assert.equal(name(renderer), 'typed-while-saving');
    await act(async () => { release(); await pending; });
    gate = null;
    const after = name(renderer);
    assert.equal(after, 'typed-while-saving');
    assert.equal(remote.rounds[0].maps[0].name, 'submitted-second');
    assert.ok(preview(renderer).submitStatus?.message.includes('admin.save.unsavedInput'));
    await act(async () => { await preview(renderer).onSubmit(); });
    assert.equal(remote.rounds[0].maps[0].name, 'typed-while-saving');
    assert.equal(storage.getItem('osumania-ladder:tournament-draft:v3:edit:review-cup'), null);
    await act(async () => renderer.unmount());
});
test('restored draft uses its original baseline and preserves server difficulty', async () => {
    let renderer = await openEditor();
    await editName(renderer, 'local-draft-title');
    await act(async () => renderer.unmount());
    const draftKey = 'osumania-ladder:tournament-draft:v3:edit:review-cup';
    const savedDraft = JSON.parse(storage.getItem(draftKey));
    assert.equal(savedDraft.baseSha, 'sha-1');
    remote.rounds[0].maps[0].difficulty = 12;
    remote.rounds[0].difficulty = { min: 12, max: 12, average: 12 };
    remote.rounds[0].typeDifficulties.RC.rf = 12;
    remoteSha = 'sha-2';
    renderer = await openEditor();
    assert.equal(name(renderer), 'local-draft-title');
    await act(async () => { await preview(renderer).onSubmit(); });
    assert.equal(writes.length, 2);
    assert.equal(remote.rounds[0].maps[0].difficulty, 12);
    assert.equal(remote.rounds[0].maps[0].name, 'local-draft-title');
    assert.deepEqual(writes.map(w => w.sha), ['sha-1', 'sha-2']);
    await act(async () => renderer.unmount());
});
test('reupload success permits another attempt, cancellation and failure retry', async () => {
    let renderer;
    const { MapUploadCell } = load(path.join(root, 'src/components/admin/MapUploader.tsx'));
    const props = { slot: 'RC1', roundId: 'round-1', isNsv: false, isUploaded: true, isUploading: false, expectedVersion: null, onUploadOsz() { }, onUploadThree() { }, onDelete() { } };
    await act(async () => { renderer = create(React.createElement(MapUploadCell, props)); });
    await act(async () => { button(renderer, '⟳').props.onClick(); });
    const beforeSuccess = renderer.root.findAllByType('input').filter(n => n.props.type === 'file').length;
    assert.ok(beforeSuccess > 0);
    await act(async () => { renderer.update(React.createElement(MapUploadCell, { ...props, isUploading: true })); });
    await act(async () => { renderer.update(React.createElement(MapUploadCell, { ...props, uploadStatus: 'success' })); });
    await act(async () => { button(renderer, '⟳').props.onClick(); });
    const afterSuccess = renderer.root.findAllByType('input').filter(n => n.props.type === 'file').length;
    assert.ok(afterSuccess > 0);
    await act(async () => renderer.root.findByProps({ title: 'mapUpload.row.cancelReupload' }).props.onClick());
    assert.equal(renderer.root.findAllByType('input').filter(n => n.props.type === 'file').length, 0);
    await click(renderer, '⟳');
    await act(async () => renderer.update(React.createElement(MapUploadCell, { ...props, isUploading: true })));
    await act(async () => renderer.update(React.createElement(MapUploadCell, { ...props, uploadStatus: 'error' })));
    assert.ok(renderer.root.findAllByType('input').some(n => n.props.type === 'file'));
    await act(async () => renderer.unmount());
});
test('RC slots reuse a deleted middle slot', async () => {
    let renderer;
    const formModule = load(path.join(root, 'src/components/admin/TournamentForm.tsx'));
    const RoundEditor = load(path.join(root, 'src/components/admin/RoundEditor.tsx')).RoundEditor;
    const fixture = makeTournament();
    memory.clear();
    fixture.rounds[0].maps = [
        { ...fixture.rounds[0].maps[0], slot: 'RC1', difficulty: 10 },
        { ...fixture.rounds[0].maps[0], slot: 'RC2', difficulty: 12 },
        { ...fixture.rounds[0].maps[0], slot: 'RC3', difficulty: 14 },
    ];
    let editRound = formModule.roundToMeta(fixture.rounds[0]);
    function RoundHarness() {
        const [r, setR] = React.useState(editRound);
        editRound = r;
        return React.createElement(RoundEditor, { round: r, index: 0, onChange: setR, onRemove() { } });
    }
    await act(async () => { renderer = create(React.createElement(RoundHarness)); });
    await act(async () => { renderer.root.findAllByType('stub-MapSlotEditor')[1].props.onRemove(); });
    await act(async () => { button(renderer, '+RC').props.onClick(); });
    const slotsAfter = editRound._maps.map(m => m.slot);
    assert.deepEqual(slotsAfter, ['RC1', 'RC3', 'RC2']);
    await act(async () => renderer.unmount());
});
test('real form serialization excludes opted-out maps', async () => {
    let renderer;
    const formModule = form;
    const fixture = makeTournament();
    fixture.rounds[0].maps = [
        { ...fixture.rounds[0].maps[0], slot: 'RC1', difficulty: 10 },
        { ...fixture.rounds[0].maps[0], slot: 'RC2', difficulty: 25, excludeFromDifficulty: true },
    ];
    fixture.rounds[0].difficulty = { min: 10, max: 10, average: 10 };
    let output = null;
    await act(async () => { renderer = create(React.createElement(formModule.TournamentForm, { initialData: fixture, baseSha: 'known', onUpdate: v => { output = v; } })); });
    const node = renderer.root.findByType('stub-RoundEditor');
    const maps = node.props.round._maps;
    const expected = load(path.join(root, 'src/lib/roundDifficulty.ts')).recalcDifficulty(maps);
    await act(async () => { node.props.onChange({ ...node.props.round, _diffMode: 'perMap' }); });
    assert.equal(output.rounds[0].difficulty.max, 10);
    assert.equal(output.rounds[0].difficulty.average, 10);
    assert.deepEqual(output.rounds[0].difficulty, expected);
    assert.equal(output.rounds[0].maps[1].excludeFromDifficulty, true);
    await act(async () => renderer.unmount());
});
test('HB serialization uses one weighted point', () => {
    const formModule = form;
    const hbRound = makeTournament().rounds[0];
    hbRound.maps = [{ slot: 'HB1', type: 'HB', realType: 'HB2', name: 'HB chart', difficulty: 10, difficultyLn: 16 }];
    const hbMeta = { ...formModule.roundToMeta(hbRound), _diffMode: 'perMap' };
    const hbActual = formModule.roundWithMetaToOutput(hbMeta).difficulty;
    const hbExpected = load(path.join(root, 'src/lib/roundDifficulty.ts')).recalcDifficulty(hbRound.maps);
    assert.equal(hbExpected.average, 14);
    assert.deepEqual(hbActual, hbExpected);
});
for (const version of [2, 3]) {
    test('v' + version + ' create preserves pending input and advances to the saved SHA for its next PUT', async () => {
        let renderer;
        const created = makeTournament();
        const createKey = 'osumania-ladder:tournament-draft:v' + version + ':create';
        storage.setItem(createKey, JSON.stringify({
            version, mode: 'create', tournamentId: created.id, savedAt: Date.now(),
            tournament: created, rounds: created.rounds.map(form.roundToMeta), step: 1, baseSha: null, baseline: null,
        }));
        await act(async () => { renderer = create(React.createElement(AdminPage)); });
        const finish = await startPendingSave(renderer);
        await editName(renderer, 'typed-during-create');
        await finish();
        assert.equal(name(renderer), 'typed-during-create');
        assert.equal(preview(renderer).isEditing, true);
        assert.equal(storage.getItem('osumania-ladder:tournament-draft:v3:create'), null);
        assert.equal(storage.getItem(createKey), null);
        await click(renderer, 'admin.tab.manage');
        const draft = JSON.parse(storage.getItem(draftKey));
        assert.equal(draft.baseSha, 'sha-created');
        assert.deepEqual(draft.baseline, remote);
        await click(renderer, 'admin.list.edit');
        await submit(renderer);
        assert.equal(writes[1].sha, 'sha-created');
        assert.equal(remote.rounds[0].maps[0].name, 'typed-during-create');
    });
}
