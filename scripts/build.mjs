// Builds the plugin for Revenge Classic (Vendetta plugin API).
// Output: dist/{manifest.json,index.js,index.html}, served as the plugin install URL.

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { transform as swcTransform } from '@swc/core'
import { rolldown } from 'rolldown'

const OutDir = 'dist'
const JsxRuntimeId = '\0classic-jsx-runtime'

/** Maps an external module to the global expression the Classic loader exposes. */
function globalFor(id) {
	if (id === 'react') return 'vendetta.metro.common.React'
	if (id.startsWith('@vendetta/')) return id.slice(1).replaceAll('/', '.')
	throw new Error(`No global for external module: ${id}`)
}

const isExternal = id => id === 'react' || id.startsWith('@vendetta/')

/** Revenge Classic exposes no JSX runtime, so JSX calls go through `React.createElement`. */
const jsxRuntimePlugin = {
	name: 'classic-jsx-runtime',
	resolveId(id) {
		if (id === 'react/jsx-runtime' || id === 'react/jsx-dev-runtime')
			return JsxRuntimeId
	},
	load(id) {
		if (id !== JsxRuntimeId) return
		return `import { createElement, Fragment } from 'react'
export { Fragment }
export function jsx(type, props, key) {
	return createElement(type, key === undefined ? props : { ...props, key })
}
export const jsxs = jsx`
	},
}

/** Same SWC settings as `@revenge-mod/plugin-cli`, which match Hermes. */
const hermesSwcPlugin = {
	name: 'hermes-swc',
	async transform(code, id) {
		if (!/\.[jt]sx?$/.test(id) || id.includes('node_modules')) return null

		const ext = extname(id)
		const ts = ext.includes('ts')
		const result = await swcTransform(code, {
			filename: id,
			jsc: {
				transform: { react: { runtime: 'automatic' } },
				parser: ts
					? { syntax: 'typescript', tsx: ext.endsWith('x') }
					: { syntax: 'ecmascript', jsx: ext.endsWith('x') },
			},
			env: {
				targets: 'fully supports es6',
				include: [
					'transform-arrow-functions',
					'transform-async-generator-functions',
					'transform-block-scoping',
					'transform-classes',
					'transform-duplicate-named-capturing-groups-regex',
					'transform-named-capturing-groups-regex',
				],
				exclude: [
					'transform-async-to-generator',
					'transform-exponentiation-operator',
					'transform-logical-assignment-operators',
					'transform-nullish-coalescing-operator',
					'transform-numeric-separator',
					'transform-object-rest-spread',
					'transform-optional-catch-binding',
					'transform-optional-chaining',
					'transform-parameters',
					'transform-template-literals',
				],
			},
		})

		return { code: result.code, map: result.map ?? null }
	},
}

const manifest = JSON.parse(await readFile('manifest.json', 'utf8'))

const bundle = await rolldown({
	input: manifest.main,
	platform: 'neutral',
	external: isExternal,
	plugins: [jsxRuntimePlugin, hermesSwcPlugin],
	transform: { target: 'es2020' },
	onwarn(warning, warn) {
		if (warning.code === 'MISSING_NAME_OPTION_FOR_IIFE_EXPORT') return
		warn(warning)
	},
})

const { output } = await bundle.generate({
	format: 'iife',
	globals: globalFor,
	exports: 'named',
	esModule: false,
	minify: true,
})
await bundle.close()

// The loader evaluates `vendetta => { return <code> }`, so the bundle must be one expression.
const code = output[0].code.trim()
if (!code.startsWith('(function'))
	throw new Error('Bundle is not an IIFE expression')

await mkdir(OutDir, { recursive: true })
await writeFile(`${OutDir}/index.js`, code, 'utf8')

manifest.main = 'index.js'
manifest.hash = createHash('sha256').update(code).digest('hex')
await writeFile(`${OutDir}/manifest.json`, JSON.stringify(manifest), 'utf8')

// GitHub Pages serves 404 for a folder without an index page, so opening the install URL in a browser looks broken
const escapeHtml = text =>
	text.replace(
		/[&<>"]/g,
		char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char],
	)
const name = escapeHtml(manifest.name)
await writeFile(
	`${OutDir}/index.html`,
	`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem}code{word-break:break-all}</style>
</head>
<body>
<h1>${name}</h1>
<p>${escapeHtml(manifest.description)}</p>
<p>This is a Revenge Classic plugin. To install it, open the <b>Plugins</b> page in Revenge settings, use the install button, and paste this page's URL:</p>
<p><code id="url"></code></p>
<p><a href="manifest.json">manifest.json</a> · <a href="index.js">index.js</a></p>
<script>document.getElementById('url').textContent = location.href.split(/[?#]/)[0]</script>
</body>
</html>
`,
	'utf8',
)

console.log(`\u2713 Built ${manifest.name} to ${OutDir}/`)
