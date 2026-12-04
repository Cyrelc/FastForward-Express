import {defineConfig, transformWithOxc} from 'vite'
import laravel from 'laravel-vite-plugin'
import react from '@vitejs/plugin-react'

// Our React components are .js files containing JSX. Vite's own Oxc transform picks the parser from the
// file extension and skips .js, so parse the app's .js files as JSX here, before anything else sees them
const appJsx = () => ({
    name: 'ffe:jsx-in-js',
    enforce: 'pre',
    async transform(code, id) {
        const [path] = id.split('?')
        if(!/\/resources\/assets\/js\/.*\.js$/.test(path) || id.includes('/node_modules/'))
            return null
        const result = await transformWithOxc(code, path, {
            lang: 'jsx',
            jsx: {runtime: 'automatic', development: process.env.NODE_ENV !== 'production'},
        })
        return {code: result.code, map: result.map}
    },
})

export default defineConfig(({mode}) => ({
    plugins: [
        appJsx(),
        laravel({
            input: [
                'resources/assets/js/app.js',
                'resources/assets/sass/app.scss',
                // Public (marketing/guest) pages
                'resources/assets/js/public.js',
                'resources/assets/sass/public.css',
                // Inlined into PDFs by Vite::content() in invoice_table / manifest_pdf blades
                'resources/assets/sass/invoice_pdf.scss',
                'resources/assets/sass/manifest_pdf.scss',
            ],
            refresh: true,
        }),
        react(),
    ],
    // Expose MIX_* .env keys (Stripe, Places) as import.meta.env.MIX_*, so .env files need no changes
    envPrefix: ['VITE_', 'MIX_'],
    resolve: {
        alias: [
            // Sass imports written for webpack: '~package/...' means node_modules/package/...
            {find: /^~(.*)$/, replacement: '$1'},
        ],
    },
    build: {
        sourcemap: true,
        rolldownOptions: {
            output: {
                minify: mode === 'production' ? {compress: {dropConsole: true}} : false,
            },
        },
    },
    // Listen on all interfaces so the dev server is reachable at the VM's LAN address, not just localhost
    server: {
        host: true,
    },
}))
