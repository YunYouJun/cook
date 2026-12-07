import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
// eslint-disable-next-line test/no-import-node-test -- The composer is a standalone build tool tested without Nuxt or Vitest startup.
import { test } from 'node:test'
import { composeProductSite } from '../scripts/compose-product-site.mjs'
import { readAndroidDownload } from '../scripts/lib/android-download.mjs'

const appleAssociationPath = '.well-known/apple-app-site-association'
const productAssociation = 'docs/.vitepress/apple-app-site-association.json'
const inputs = {
  'dist/index.html': '<div id="__nuxt">app shell</div>',
  'dist/200.html': '<div id="__nuxt">fallback shell</div>',
  'dist/404.html': 'old app 404',
  'dist/_nuxt/app.js': 'app bundle',
  'dist/assets/app-only.js': 'legacy public app asset',
  'dist/assets/shared/icon.svg': 'identical shared icon',
  'dist/auth/callback/index.html': 'existing same-origin callback',
  'dist/auth/wechat/index.html': 'native callback fallback',
  [`dist/${appleAssociationPath}`]: readFileSync(new URL(`../apps/web/public/${appleAssociationPath}`, import.meta.url), 'utf8'),
  'dist/.well-known/assetlinks.json': '[]',
  'dist/.well-known/cook-build.json': JSON.stringify({ schemaVersion: 1, productId: 'cook', repository: 'YunYouJun/cook', commitSha: 'a'.repeat(40), version: '2.0.0', builtAt: '2026-10-28T12:00:00.000Z', dirty: false }),
  'dist/sw.js': 'retire the old service worker',
  'dist/about/index.html': 'submitted product snapshot',
  'dist/about/terms.html': 'existing agreement',
  'dist/about/site.css': 'agreement styles',
  'dist/about/assets/icon.svg': 'agreement icon',
  'dist/settings/index.html': 'existing settings shell',
  'docs/.vitepress/dist/index.html': '<h1>creative product landing</h1>',
  'docs/.vitepress/dist/404.html': 'documentation 404',
  'docs/.vitepress/dist/assets/site.js': 'documentation bundle',
  'docs/.vitepress/dist/assets/shared/icon.svg': 'identical shared icon',
  'docs/.vitepress/dist/terms.html': 'current product agreement',
  'docs/.vitepress/dist/privacy.html': 'privacy policy',
  'docs/.vitepress/dist/guide/start.html': 'getting started',
  'docs/.vitepress/dist/guide/ios-beta.html': '<h1>云食册 iOS 体验测试</h1>',
  'docs/.vitepress/dist/guide/android-download.html': '<h1>云食册 Android 下载</h1>',
  [productAssociation]: readFileSync(new URL(`../${productAssociation}`, import.meta.url), 'utf8'),
  'edgeone.json': JSON.stringify({
    headers: ['/auth/wechat/*', '/auth/callback', '/auth/callback/*'].map(source => ({
      source,
      headers: [
        { key: 'Cache-Control', value: 'no-store' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
      ],
    })),
  }),
}

function fixture(run, omitted = []) {
  const temporaryParent = realpathSync(tmpdir())
  const root = realpathSync(mkdtempSync(join(temporaryParent, 'cook-product-site-')))
  const write = (path, content) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  try {
    for (const [path, content] of Object.entries(inputs)) {
      if (!omitted.some(prefix => path.startsWith(prefix)))
        write(path, content)
    }
    run({ root, write, read: path => readFileSync(join(root, path), 'utf8') })
  }
  finally {
    assert.equal(dirname(root), temporaryParent)
    assert.ok(basename(root).startsWith('cook-product-site-'))
    assert.equal(realpathSync(root), root)
    rmSync(root, { recursive: true, force: true })
  }
}

test('documentation owns root and unknown-page HTML while legacy resources survive unchanged', () => {
  fixture(({ root, read }) => {
    assert.equal(composeProductSite(root), join(root, 'dist-site'))
    assert.equal(read('dist-site/index.html'), inputs['docs/.vitepress/dist/index.html'])
    assert.equal(read('dist-site/404.html'), 'documentation 404')
    assert.equal(read('dist-site/guide/start.html'), 'getting started')
    assert.equal(read('dist-site/privacy.html'), 'privacy policy')
    assert.equal(read('dist-site/assets/site.js'), 'documentation bundle')
    assert.equal(read('dist-site/assets/app-only.js'), 'legacy public app asset')
    assert.equal(read('dist-site/assets/shared/icon.svg'), 'identical shared icon')
    assert.equal(read('dist-site/terms.html'), 'current product agreement')
    assert.equal(read('dist-site/edgeone.json'), inputs['edgeone.json'])
    for (const path of ['_nuxt/app.js', 'auth/callback/index.html', 'auth/wechat/index.html', '.well-known/assetlinks.json', '.well-known/cook-build.json', 'sw.js', 'about/site.css', 'about/assets/icon.svg', 'settings/index.html'])
      assert.equal(read(`dist-site/${path}`), inputs[`dist/${path}`], path)
    assert.equal(existsSync(join(root, 'dist-site/200.html')), false)
    assert.equal(existsSync(join(root, 'dist-site/unknown-doc/index.html')), false)
    for (const [path, content] of Object.entries(inputs))
      assert.equal(read(path), content, `input must remain unchanged: ${path}`)
    assert.equal(existsSync(join(root, 'dist/home')), false)
  })
})

test('Apple associated domains advertise the links handled on each production host', () => {
  fixture(({ root, read }) => {
    composeProductSite(root)
    assert.equal(read(`dist/${appleAssociationPath}`), inputs[`dist/${appleAssociationPath}`])
    assert.equal(read(`dist-site/${appleAssociationPath}`), inputs[productAssociation])
    const appID = 'QT792GAY4C.fun.yunle.cook'
    const web = JSON.parse(read(`dist/${appleAssociationPath}`))
    const product = JSON.parse(read(`dist-site/${appleAssociationPath}`))
    assert.deepEqual(web.webcredentials.apps, [appID])
    assert.deepEqual(web.applinks.details, [{
      appIDs: [appID],
      components: [
        { '/': '/auth/wechat/*' },
        { '/': '/auth/native-callback' },
        { '/': '/auth/callback', '?': { platform: 'native' }, '#': 'ylf_sso=*' },
      ],
    }])
    assert.deepEqual(product.applinks.details, [{
      appIDs: [appID],
      components: [
        { '/': '/recipes/share', '?': { id: '?*' } },
        { '/': '/recipes/share/', '?': { id: '?*' } },
      ],
    }])
  })
})

test('both iOS beta guide URLs serve the same HTML on the product site', () => {
  fixture(({ root, read }) => {
    composeProductSite(root)
    const guide = inputs['docs/.vitepress/dist/guide/ios-beta.html']
    assert.equal(read('dist-site/guide/ios-beta'), guide)
    assert.equal(read('dist-site/guide/ios-beta.html'), guide)
    assert.equal(existsSync(join(root, 'dist/guide/ios-beta')), false)
  })

  const config = JSON.parse(readFileSync(new URL('../edgeone.json', import.meta.url), 'utf8'))
  // EdgeOne's exact match skips requests with a query string.
  const headers = config.headers.find(rule => rule.source === '/guide/ios-beta*')?.headers ?? []
  assert.ok(headers.some(header => header.key === 'Content-Type' && header.value === 'text/html; charset=utf-8'))
})

test('Android download guide serves HTML at both URLs on the product site', () => {
  fixture(({ root, read }) => {
    composeProductSite(root)
    const route = 'guide/android-download'
    assert.equal(read(`dist-site/${route}`), inputs[`docs/.vitepress/dist/${route}.html`])
    assert.equal(read(`dist-site/${route}.html`), read(`dist-site/${route}`))
  })

  const config = JSON.parse(readFileSync(new URL('../edgeone.json', import.meta.url), 'utf8'))
  const headers = config.headers.find(rule => rule.source === '/guide/android-download*')?.headers ?? []
  assert.ok(headers.some(header => header.key === 'Content-Type' && header.value === 'text/html; charset=utf-8'))
})

test('the APK download is absent until a release is configured with a matching association certificate', () => {
  const certificate = Array.from({ length: 32 }).fill('AB').join(':')
  const sha256 = 'a'.repeat(64)
  const release = { versionName: '2.0.0-alpha.2', versionCode: 2, sha256, certificates: [certificate] }
  const environment = {
    COOK_ANDROID_APK_RELEASE: JSON.stringify(release),
    COOK_ANDROID_LINKS_SHA256: certificate,
  }

  assert.equal(readAndroidDownload({ COOK_ANDROID_LINKS_SHA256: certificate }), null)
  assert.throws(() => readAndroidDownload({ ...environment, COOK_ANDROID_LINKS_SHA256: '' }), /signing certificate/)
  assert.throws(() => readAndroidDownload({ ...environment, COOK_ANDROID_APK_RELEASE: JSON.stringify({ ...release, versionName: '../other' }) }), /Invalid/)
  assert.deepEqual(readAndroidDownload(environment), {
    versionName: release.versionName,
    versionCode: release.versionCode,
    sha256,
    url: `https://assets.yunle.fun/cook/android/releases/cook-${release.versionName}-${release.versionCode}-${sha256}.apk`,
  })
})

test('only composed marketing aliases navigate to fixed destinations through complete HTML', () => {
  fixture(({ root, write, read }) => {
    const original = {
      ...JSON.parse(inputs['edgeone.json']),
      redirects: [{ source: '/old-news', destination: '/news', statusCode: 302 }],
      buildCommand: 'pnpm build',
    }
    const originalText = JSON.stringify(original)
    write('edgeone.json', originalText)
    composeProductSite(root)
    assert.equal(read('edgeone.json'), originalText)
    assert.equal(read('dist-site/edgeone.json'), originalText)
    for (const [path, destination, label] of [
      ['about/index.html', '/', '食用手册官网'],
      ['about/terms.html', '/terms', '用户协议'],
    ]) {
      const html = read(`dist-site/${path}`)
      assert.match(html, /^<!doctype html>\n<html lang="zh-CN">/)
      assert.ok(html.includes('<meta charset="utf-8">'))
      assert.ok(html.includes(`<link rel="canonical" href="https://cook.yunle.fun${destination}">`))
      assert.ok(html.includes(`<meta http-equiv="refresh" content="0; url=${destination}">`))
      assert.ok(html.includes(`<a href="${destination}">${label}</a>`))
      assert.match(html, /<\/body>\n<\/html>\n$/)
      assert.doesNotMatch(html, /<script|location\.|\?|submitted product snapshot|existing agreement/i)
    }
    assert.equal(read('dist-site/auth/callback/index.html'), inputs['dist/auth/callback/index.html'])
    assert.equal(read('dist-site/about/me/index.html'), inputs['dist/200.html'])
    assert.equal(read('dist-site/about/acknowledgements/index.html'), inputs['dist/200.html'])
    assert.equal(read('dist/about/index.html'), 'submitted product snapshot')
    assert.equal(read('dist/about/terms.html'), 'existing agreement')
  })
})

test('root configuration protects callbacks without redirecting them or the submitted about page', () => {
  const config = JSON.parse(readFileSync(new URL('../edgeone.json', import.meta.url), 'utf8'))
  for (const source of ['/auth/wechat/*', '/auth/callback', '/auth/callback/*', '/auth/native-callback', '/auth/native-callback/*']) {
    const headers = config.headers.find(rule => rule.source === source)?.headers ?? []
    assert.ok(headers.some(header => header.key === 'Cache-Control' && header.value === 'no-store'), source)
    assert.ok(headers.some(header => header.key === 'Referrer-Policy' && header.value === 'no-referrer'), source)
  }
  assert.equal(config.redirects, undefined)
})

test('different contents or file-directory conflicts at shared asset URLs fail before replacing output', () => {
  for (const collision of ['assets/shared/icon.svg', 'assets/shared']) {
    fixture(({ root, write, read }) => {
      write(`docs/.vitepress/dist/${collision}`, 'would break the existing app')
      write('dist-site/index.html', 'previous successful build')
      assert.throws(() => composeProductSite(root), /asset conflicts with legacy app asset/)
      assert.equal(read('dist-site/index.html'), 'previous successful build')
      assert.equal(read('dist/assets/shared/icon.svg'), 'identical shared icon')
    }, collision === 'assets/shared' ? ['docs/.vitepress/dist/assets/shared/'] : [])
  }
})

test('explicit app routes and aliases get fallback shells without replacing prerendered routes', () => {
  fixture(({ root, read }) => {
    composeProductSite(root)
    for (const route of ['home', 'tabs', 'my', 'library', 'apps', 'random', 'user', 'tabs/home', 'tabs/my', 'tabs/library', 'tabs/apps', 'apps/random', 'recipes', 'recipes/favorites', 'recipes/history', 'recipes/mine', 'recipes/new', 'cookbooks', 'cookbooks/new', 'catalog', 'feedback', 'help', 'changelog', 'about/me', 'about/acknowledgements'])
      assert.equal(read(`dist-site/${route}/index.html`), inputs['dist/200.html'], route)
    assert.equal(read('dist-site/settings/index.html'), 'existing settings shell')
    assert.equal(read('dist-site/auth/callback/index.html'), 'existing same-origin callback')
  })
})

test('root app shell supplies compatibility routes when no 200 shell or callback was generated', () => {
  fixture(({ root, read }) => {
    composeProductSite(root)
    assert.equal(read('dist-site/home/index.html'), inputs['dist/index.html'])
    assert.equal(read('dist-site/auth/callback/index.html'), inputs['dist/index.html'])
    assert.equal(read('dist-site/auth/native-callback/index.html'), inputs['dist/index.html'])
  }, ['dist/200.html', 'dist/auth/callback/'])
})

test('missing build inputs fail before replacing an existing output', () => {
  for (const missing of ['dist/index.html', 'dist/_nuxt/', 'dist/sw.js', 'dist/.well-known/', 'dist/.well-known/cook-build.json', 'dist/auth/wechat/', 'dist/about/terms.html', 'docs/.vitepress/dist/', 'docs/.vitepress/dist/index.html', 'docs/.vitepress/dist/404.html', 'docs/.vitepress/dist/terms.html', productAssociation, 'edgeone.json']) {
    fixture(({ root, write, read }) => {
      write('dist-site/index.html', 'previous successful build')
      assert.throws(() => composeProductSite(root), /Missing (file|directory)/, missing)
      assert.equal(read('dist-site/index.html'), 'previous successful build', missing)
    }, [missing])
  }
})

test('documentation cannot overwrite callback resources or app route entry points', () => {
  for (const collision of ['_nuxt/app.js', 'auth/callback/index.html', '.well-known/apple-app-site-association', '.well-known/cook-build.json', 'sw.js', 'about/index.html', 'settings/index.html', 'recipes.html']) {
    fixture(({ root, write, read }) => {
      write(`docs/.vitepress/dist/${collision}`, 'conflicting documentation output')
      write('dist-site/index.html', 'previous successful build')
      assert.throws(() => composeProductSite(root), /collides with legacy app/, collision)
      assert.equal(read('dist-site/index.html'), 'previous successful build')
      assert.equal(read('dist/index.html'), inputs['dist/index.html'])
    })
  }
})

test('symlink output cannot delete a source build, including a dangling target', () => {
  for (const target of ['dist', 'docs/.vitepress/dist', 'missing-output']) {
    fixture(({ root, read }) => {
      symlinkSync(join(root, target), join(root, 'dist-site'), 'dir')
      assert.throws(() => composeProductSite(root), /Refusing symlink output/)
      assert.equal(read('dist/index.html'), inputs['dist/index.html'])
      assert.equal(read('docs/.vitepress/dist/index.html'), inputs['docs/.vitepress/dist/index.html'])
    })
  }
})

test('a completed rebuild replaces stale output without changing either source build', () => {
  fixture(({ root, write, read }) => {
    composeProductSite(root)
    write('dist-site/stale.html', 'obsolete')
    composeProductSite(root)
    assert.equal(existsSync(join(root, 'dist-site/stale.html')), false)
    assert.equal(read('dist-site/index.html'), inputs['docs/.vitepress/dist/index.html'])
    assert.equal(read('dist/index.html'), inputs['dist/index.html'])
    assert.equal(read('docs/.vitepress/dist/index.html'), inputs['docs/.vitepress/dist/index.html'])
  })
})
