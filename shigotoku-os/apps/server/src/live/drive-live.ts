// 実 Drive 試験(直接 Drive API 層: OS のストレージ層 + GoogleDriveClient。MCP/OAuth は経由しない)
//   事前: gcloud auth application-default login(admin@shigotoku.com)
//   実行: node --experimental-strip-types apps/server/src/live/drive-live.ts
// 検証フォルダ外へは、メタデータの存在確認(拒否されることの確認)以外のアクセスをしない。
import { GoogleDriveClient, StorageError } from '@shigotoku-os/storage';
import { Recorder, assert, expectCode, loadConfig, realDrive, saveLocal, scoped, stamp } from './common.ts';

const cfg = loadConfig();
const drive = realDrive(cfg);
const rec = new Recorder('直接 Drive API(ストレージ層)');
const tag = `sgk-verify-${stamp()}`;
const root = scoped(drive, cfg.rootFolderId);
const cursorRoot = scoped(drive, cfg.folders.cursor);

let cursorFile = '';
let sharedFile = '';
let version = '';

const preflight = await rec.step('A1', '検証フォルダへアクセスできる(共有ドライブ対応)', async (note) => {
  const f = await drive.getFile(cfg.rootFolderId);
  assert(f, 'フォルダを取得できない(認証または共有設定を確認)');
  note(`name=${f.name}`);
});
if (!preflight) {
  console.error('認証または共有設定の問題です。gcloud auth application-default login を admin@shigotoku.com で実行してください。');
} else {
  await rec.step('A2', '子フォルダ一覧を取得できる', async (note) => {
    const kids = await drive.listChildren([cfg.rootFolderId], { foldersOnly: true });
    const names = kids.map((k) => k.name).sort();
    note(`folders=${names.join(',')}`);
    assert(kids.some((k) => k.id === cfg.folders.cursor), '02_Cursor が見つからない');
  });

  await rec.step('B1', '作成済みテストファイルを読み取れる', async (note, file) => {
    file(cfg.existingTestFileId);
    const r = await root.read(cfg.existingTestFileId, 0, 10_000);
    note(`name=${r.meta.name}`);
    assert(r.text?.includes('CREATE OK'), `期待内容なし: ${r.text?.slice(0, 80)}`);
  });

  await rec.step('B2', '02_Cursor に Markdown を新規保存', async (note, file) => {
    const m = await root.create({ name: `${tag}-cursor.md`, content: `# ${tag}\nCursor 保存試験\n`, mimeType: 'text/markdown', parentId: cfg.folders.cursor });
    cursorFile = m.id;
    version = m.version ?? '';
    file(m.id);
    note(`id=${m.id} version=${m.version}`);
    assert(m.id, 'id なし');
  });

  await rec.step('B3', '保存したファイルを読み取れる', async (note, file) => {
    file(cursorFile);
    const r = await root.read(cursorFile, 0, 10_000);
    assert(r.text?.includes('Cursor 保存試験'), '本文が一致しない');
    version = r.meta.version ?? version;
    note(`version=${version}`);
  });

  await rec.step('B4', '保存したファイルを更新できる(バージョン一致)', async (note, file) => {
    file(cursorFile);
    const u = await root.update(cursorFile, `# ${tag}\nCursor 保存試験\n更新 OK\n`, version);
    const r = await root.read(cursorFile, 0, 10_000);
    assert(r.text?.includes('更新 OK'), '更新が反映されていない');
    note(`version ${version} -> ${u.version}`);
    assert(u.version !== version, 'バージョンが変わっていない(競合検出が成り立たない)');
    version = u.version ?? version;
  });

  await rec.step('B4b', '更新後も親フォルダが変わっていない(移動されない)', async (note, file) => {
    file(cursorFile);
    const f = await drive.getFile(cursorFile);
    assert(f?.parents?.includes(cfg.folders.cursor) && f.parents.length === 1, `parents=${f?.parents?.join(',')}`);
    note(`parents=${f?.parents?.join(',')}`);
  });

  await rec.step('B5', '03_Shared に共有試験用ファイルを作成', async (note, file) => {
    const m = await root.create({ name: `${tag}-shared.md`, content: `# ${tag}\n共有試験用\n`, mimeType: 'text/markdown', parentId: cfg.folders.shared });
    sharedFile = m.id;
    file(m.id);
    note(`id=${m.id}`);
  });

  await rec.step('B6a', '範囲外(02_Cursor 基点から 03_Shared の資料)の読取を拒否', async (note, file) => {
    file(sharedFile);
    note(`code=${await expectCode(() => cursorRoot.read(sharedFile, 0, 100), ['NOT_FOUND', 'OUT_OF_SCOPE'])}`);
  });
  await rec.step('B6b', '範囲外ファイルの更新を拒否し、内容は変わらない', async (note, file) => {
    file(sharedFile);
    note(`code=${await expectCode(() => cursorRoot.update(sharedFile, 'x', '1'), ['NOT_FOUND', 'OUT_OF_SCOPE'])}`);
    const r = await root.read(sharedFile, 0, 1000);
    assert(!r.text?.startsWith('x') && r.text?.includes('共有試験用'), '内容が変わっている');
  });
  await rec.step('B6c', '検証フォルダの外(共有ドライブ直下)を保存先に指定できない', async (note) => {
    note(`create parent=sharedDrive: ${await expectCode(() => root.create({ name: `${tag}-out.md`, content: 'x', mimeType: 'text/markdown', parentId: cfg.sharedDriveId }), ['NOT_FOUND', 'OUT_OF_SCOPE'])}`);
    note(`read sharedDrive: ${await expectCode(() => root.read(cfg.sharedDriveId, 0, 10), ['NOT_FOUND', 'OUT_OF_SCOPE'])}`);
  });

  await rec.step('B7a', '削除・共有権限変更・移動の操作が API として存在しない', async (note) => {
    const bad = /delete|remove|trash|share|permission|move|copy/i;
    const names = [...Object.getOwnPropertyNames(Object.getPrototypeOf(root)), ...Object.getOwnPropertyNames(Object.getPrototypeOf(Object.getPrototypeOf(root))), ...Object.getOwnPropertyNames(GoogleDriveClient.prototype)].filter((n) => bad.test(n));
    note(`危険名のメソッド: ${names.length === 0 ? 'なし' : names.join(',')}`);
    assert(names.length === 0, `存在: ${names.join(',')}`);
  });
  await rec.step('B7b', '不正なファイル名・MIME を拒否', async (note) => {
    note(await expectCode(() => root.create({ name: '../x.md', content: 'x', mimeType: 'text/markdown', parentId: cfg.folders.cursor }), ['INVALID']));
    note(await expectCode(() => root.create({ name: 'a/b.md', content: 'x', mimeType: 'text/markdown', parentId: cfg.folders.cursor }), ['INVALID']));
    note(await expectCode(() => root.create({ name: `${tag}.zip`, content: 'x', mimeType: 'application/zip', parentId: cfg.folders.cursor }), ['INVALID']));
  });
  await rec.step('B7c', '既存のテストファイル以外(フォルダ)の更新を拒否', async (note) => {
    note(await expectCode(() => root.update(cfg.folders.cursor, 'x', '1'), ['INVALID', 'UNSUPPORTED', 'NOT_FOUND', 'CONFLICT', 'FORBIDDEN']));
  });

  await rec.step('B8a', '同時更新(同一プロセス・同一バージョン): 片方のみ成功、片方は CONFLICT', async (note, file) => {
    file(cursorFile);
    const res = await Promise.allSettled([root.update(cursorFile, `# ${tag}\nA\n`, version), root.update(cursorFile, `# ${tag}\nB\n`, version)]);
    const ok = res.filter((r) => r.status === 'fulfilled').length;
    const conflict = res.filter((r) => r.status === 'rejected' && (r.reason as StorageError).code === 'CONFLICT').length;
    note(`success=${ok} conflict=${conflict}`);
    assert(ok === 1 && conflict === 1, `想定外: ok=${ok} conflict=${conflict}`);
    version = (await root.stat(cursorFile)).version ?? version;
  });
  await rec.step('B8b', '【観測】別インスタンス間の同時更新(ロック共有なし)', async (note, file) => {
    // 複数インスタンス運用の残余リスクの実測。結果は PASS/FAIL ではなく「観測」として記録する
    file(cursorFile);
    const other = scoped(realDrive(cfg), cfg.rootFolderId);
    const res = await Promise.allSettled([root.update(cursorFile, `# ${tag}\nX\n`, version), other.update(cursorFile, `# ${tag}\nY\n`, version)]);
    const ok = res.filter((r) => r.status === 'fulfilled').length;
    note(`観測: 両方成功=${ok === 2}(true なら後勝ちの上書きが起きうる = 複数インスタンスでは分散ロックが必要)。success=${ok}`);
  });

  await rec.step('B8c', '認証失効(401)を UNAUTHENTICATED として扱い、再試行しない', async (note) => {
    let calls = 0;
    const dead = new GoogleDriveClient({
      auth: { getClient: async () => ({ request: async () => { calls++; throw Object.assign(new Error('invalid_grant'), { response: { status: 401 } }); } }) },
      maxAttempts: 3,
      sleep: async () => {},
    });
    note(await expectCode(() => scoped(dead, cfg.rootFolderId).read(cfg.existingTestFileId, 0, 10), ['UNAUTHENTICATED']));
    note(`calls=${calls}`);
    assert(calls === 1, '認証エラーを再試行している');
  });
  await rec.step('B8d', '通信エラーは再試行後に UPSTREAM(エラー内容に認証情報を含まない)', async (note) => {
    let calls = 0;
    const down = new GoogleDriveClient({
      auth: { getClient: async () => ({ request: async () => { calls++; throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); } }) },
      maxAttempts: 3,
      sleep: async () => {},
    });
    let msg = '';
    try {
      await down.getFile(cfg.rootFolderId);
    } catch (e) {
      msg = (e as Error).message;
      note(`code=${(e as StorageError).code} calls=${calls}`);
      assert((e as StorageError).code === 'UPSTREAM', 'UPSTREAM ではない');
    }
    assert(calls === 3, `再試行回数=${calls}`);
    assert(!/ya29|Bearer|ECONNREFUSED/.test(msg), `エラーに内部情報: ${msg}`);
  });
  rec.skip('B8e', '実際のトークン失効・ネットワーク断', '人手での再現が必要(スタブでの代替は B8c/B8d)');
}

const md = rec.markdown('直接 Drive API 試験結果(OS ストレージ層)', `\n作成した試験ファイル(削除機能は意図的に無いため残る): 02_Cursor=${cursorFile} / 03_Shared=${sharedFile}\n`);
console.log(rec.summary());
const local = saveLocal(`drive-direct-${tag}.md`, md);
console.log(`local: ${local}`);
if (preflight) {
  try {
    const m = await root.create({ name: `${tag}-direct-drive-result.md`, content: md, mimeType: 'text/markdown', parentId: cfg.folders.testResults });
    console.log(`04_TestResults に保存: ${m.id}`);
  } catch (e) {
    console.log(`04_TestResults への保存に失敗: ${(e as Error).message}`);
  }
}
saveLocal(`drive-direct-${tag}.json`, JSON.stringify(rec.results, null, 2));
process.exit(rec.results.some((r) => r.status === 'FAIL') ? 1 : 0);
