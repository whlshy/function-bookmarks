import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import {
  isManifestLocalizationMissing,
  NlsBundle,
  nlsLocaleCandidates,
  resolveLocaleBundle,
} from '../../src/util/manifestLocale';

const ROOT = path.resolve(__dirname, '../../..');
const rawPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as unknown;
const nlsEn = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.nls.json'), 'utf8')) as NlsBundle;
const nlsZhTw = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.nls.zh-tw.json'), 'utf8')) as NlsBundle;
const nlsZhCn = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.nls.zh-cn.json'), 'utf8')) as NlsBundle;
const nlsJa = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.nls.ja.json'), 'utf8')) as NlsBundle;
const nlsKo = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.nls.ko.json'), 'utf8')) as NlsBundle;

const ALL_LOCALES: Record<string, NlsBundle> = {
  'zh-tw': nlsZhTw,
  'zh-cn': nlsZhCn,
  ja: nlsJa,
  ko: nlsKo,
};

/** 模擬 VS Code 載入 manifest 時將 `%key%` 換成對應語系文字。 */
function localizeManifest(node: unknown, bundle: NlsBundle): unknown {
  if (typeof node === 'string') {
    const m = /^%([^%]+)%$/.exec(node);
    if (m) {
      const entry = bundle[m[1]];
      if (typeof entry === 'string') {
        return entry;
      }
      if (entry && typeof entry === 'object') {
        return entry.message;
      }
    }
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((item) => localizeManifest(item, bundle));
  }
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      out[k] = localizeManifest(v, bundle);
    }
    return out;
  }
  return node;
}

const enPkg = localizeManifest(rawPkg, nlsEn);

describe('套件描述層語系偵測（manifestLocale）', () => {
  describe('nlsLocaleCandidates 與 resolveLocaleBundle', () => {
    it('英文介面與無效語系回傳空陣列', () => {
      for (const lang of ['', '   ', 'en', 'EN', 'en-US', 'en_gb', '../zh-tw', 'zh--tw']) {
        assert.deepStrictEqual(nlsLocaleCandidates(lang), [], `language=${lang}`);
      }
    });

    it('依由精確到寬泛的順序產生候選語系', () => {
      assert.deepStrictEqual(nlsLocaleCandidates('zh-tw'), ['zh-tw', 'zh']);
      assert.deepStrictEqual(nlsLocaleCandidates('zh-TW'), ['zh-tw', 'zh']);
      assert.deepStrictEqual(nlsLocaleCandidates('zh_tw'), ['zh-tw', 'zh']);
      assert.deepStrictEqual(nlsLocaleCandidates('zh-Hant-TW'), ['zh-hant-tw', 'zh-hant', 'zh']);
      assert.deepStrictEqual(nlsLocaleCandidates('ja'), ['ja']);
    });

    it('優先選精確語系，找不到才退回主語系', () => {
      assert.strictEqual(resolveLocaleBundle('zh-tw', { 'zh-tw': nlsZhTw, zh: nlsZhCn }), nlsZhTw);
      assert.strictEqual(resolveLocaleBundle('zh-tw', { zh: nlsZhCn }), nlsZhCn);
      assert.strictEqual(resolveLocaleBundle('zh-TW', { 'zh-tw': nlsZhTw }), nlsZhTw);
      assert.strictEqual(resolveLocaleBundle('de', ALL_LOCALES), undefined);
      assert.strictEqual(resolveLocaleBundle('en-US', ALL_LOCALES), undefined);
    });
  });

  describe('isManifestLocalizationMissing', () => {
    it('各支援語系正常套用翻譯時回傳 false', () => {
      for (const [lang, bundle] of Object.entries(ALL_LOCALES)) {
        const localizedPkg = localizeManifest(rawPkg, bundle);
        assert.strictEqual(
          isManifestLocalizationMissing({
            language: lang,
            packageJSON: localizedPkg,
            defaultNls: nlsEn,
            localeBundles: ALL_LOCALES,
          }),
          false,
          `${lang} 正常翻譯不應誤報`,
        );
      }
    });

    it('非英文介面但實際描述層誤套英文時回傳 true', () => {
      for (const lang of ['zh-tw', 'zh-TW', 'zh-cn', 'ja', 'ko']) {
        assert.strictEqual(
          isManifestLocalizationMissing({
            language: lang,
            packageJSON: enPkg,
            defaultNls: nlsEn,
            localeBundles: ALL_LOCALES,
          }),
          true,
          `${lang} 誤套英文應偵測出來`,
        );
      }
    });

    it('英文介面（en、en-*）不誤報', () => {
      for (const lang of ['en', 'en-US', 'en-gb', 'EN']) {
        assert.strictEqual(
          isManifestLocalizationMissing({
            language: lang,
            packageJSON: enPkg,
            defaultNls: nlsEn,
            localeBundles: ALL_LOCALES,
          }),
          false,
          `${lang} 英文介面不應誤報`,
        );
      }
    });

    it('沒有對應語系檔（例如德文、法文）時不誤報', () => {
      for (const lang of ['de', 'de-DE', 'fr', 'pt-br', 'qps-ploc']) {
        assert.strictEqual(
          isManifestLocalizationMissing({
            language: lang,
            packageJSON: enPkg,
            defaultNls: nlsEn,
            localeBundles: ALL_LOCALES,
          }),
          false,
          `${lang} 無對應語系檔不應誤報`,
        );
      }
    });

    it('zh-tw 找不到專屬檔時可退回 zh 語系檔判斷', () => {
      const zhOnly = { zh: nlsZhTw };
      assert.strictEqual(
        isManifestLocalizationMissing({
          language: 'zh-tw',
          packageJSON: enPkg,
          defaultNls: nlsEn,
          localeBundles: zhOnly,
        }),
        true,
        '退回 zh 後應偵測出誤套英文',
      );
      assert.strictEqual(
        isManifestLocalizationMissing({
          language: 'zh-tw',
          packageJSON: localizeManifest(rawPkg, nlsZhTw),
          defaultNls: nlsEn,
          localeBundles: zhOnly,
        }),
        false,
        '退回 zh 後正常中文不應誤報',
      );
    });

    it('描述層為 %key% 佔位字串時不誤報', () => {
      assert.strictEqual(
        isManifestLocalizationMissing({
          language: 'zh-tw',
          packageJSON: rawPkg,
          defaultNls: nlsEn,
          localeBundles: ALL_LOCALES,
        }),
        false,
        '全部為佔位字串不應誤報',
      );

      const partialPlaceholder = {
        ...(enPkg as Record<string, unknown>),
        displayName: '%displayName%',
      };
      assert.strictEqual(
        isManifestLocalizationMissing({
          language: 'zh-tw',
          packageJSON: partialPlaceholder,
          defaultNls: nlsEn,
          localeBundles: ALL_LOCALES,
        }),
        false,
        '部分欄位仍為佔位字串不應誤報',
      );
    });

    it('其他無法判斷的值、缺欄位或部分已翻譯狀態不誤報', () => {
      for (const weird of [
        null,
        undefined,
        {},
        { displayName: 'Something Unexpected' },
        {
          displayName: nlsEn.displayName,
          contributes: {
            views: { functionBookmarks: [{ id: 'functionBookmarks.tree', name: nlsZhTw['view.tree.name'] }] },
            commands: [{ command: 'functionBookmarks.refresh', title: nlsEn['command.refresh'] }],
          },
        },
      ]) {
        assert.strictEqual(
          isManifestLocalizationMissing({
            language: 'zh-tw',
            packageJSON: weird,
            defaultNls: nlsEn,
            localeBundles: ALL_LOCALES,
          }),
          false,
        );
      }
    });

    it('語系檔的翻譯與英文相同時略過該欄位，全部相同時不誤報', () => {
      const sameAsEn: NlsBundle = {
        displayName: nlsEn.displayName,
        'view.tree.name': nlsEn['view.tree.name'],
        'command.refresh': nlsEn['command.refresh'],
      };
      assert.strictEqual(
        isManifestLocalizationMissing({
          language: 'zh-tw',
          packageJSON: enPkg,
          defaultNls: nlsEn,
          localeBundles: { 'zh-tw': sameAsEn },
        }),
        false,
      );

      // 若 displayName 沿用英文，但 view.tree.name 與 command.refresh 有翻譯，誤套英文仍可偵測
      const partialTranslated: NlsBundle = {
        displayName: nlsEn.displayName,
        'view.tree.name': 'Signets',
        'command.refresh': 'Actualiser',
      };
      assert.strictEqual(
        isManifestLocalizationMissing({
          language: 'fr',
          packageJSON: enPkg,
          defaultNls: nlsEn,
          localeBundles: { fr: partialTranslated },
        }),
        true,
      );
    });

    it('相容物件格式的 NLS 條目（{ message }）與本地化字串（{ value }）', () => {
      const objectNls: NlsBundle = {
        displayName: { message: 'Function Bookmarks 函式書籤' },
        'view.tree.name': { message: '函式書籤' },
        'command.refresh': { message: '重新整理' },
      };
      const pkgWithLocalizedObj = {
        displayName: 'Function Bookmarks',
        contributes: {
          views: { functionBookmarks: [{ id: 'functionBookmarks.tree', name: 'Bookmarks' }] },
          commands: [{ command: 'functionBookmarks.refresh', title: { value: 'Refresh', original: 'Refresh' } }],
        },
      };
      assert.strictEqual(
        isManifestLocalizationMissing({
          language: 'zh-tw',
          packageJSON: pkgWithLocalizedObj,
          defaultNls: nlsEn,
          localeBundles: { 'zh-tw': objectNls },
        }),
        true,
      );
    });
  });
});
