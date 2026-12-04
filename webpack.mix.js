let mix = require('laravel-mix');
const TerserPlugin = require('terser-webpack-plugin');

/*
 |--------------------------------------------------------------------------
 | Mix Asset Management
 |--------------------------------------------------------------------------
 |
 | Mix provides a clean, fluent API for defining some Webpack build steps
 | for your Laravel application. By default, we are compiling the Sass
 | file for the application as well as bundling up all the JS files.
 |
 */

mix.js('resources/assets/js/app.js', 'public/compiled_js')
   .react()
   .sass('resources/assets/sass/app.scss', 'public/css')
   .sass('resources/assets/sass/invoice_pdf.scss', 'public/css')
   .sass('resources/assets/sass/manifest_pdf.scss', 'public/css')
   .sourceMaps();

mix.scripts([
    'node_modules/bootstrap/dist/js/bootstrap.min.js',
    'resources/assets/js/public/utils.js'
], 'public/compiled_js/public.js');

mix.styles([
   'node_modules/bootstrap/dist/css/bootstrap.min.css',
   'resources/assets/sass/public/login.css',
   'resources/assets/sass/public/app2.css',
], 'public/css/public.css');

// Persist webpack's module cache to node_modules/.cache/webpack so repeat builds skip unchanged work.
// Changing this file invalidates it; if a build ever looks stale, delete that folder.
mix.webpackConfig(webpack => ({
   plugins: [
      // moment (pulled in by @react-awesome-query-builder) bundles ~240 KB of locales; we only use English, which is built in
      new webpack.IgnorePlugin({resourceRegExp: /^\.\/locale$/, contextRegExp: /moment$/}),
   ],
   cache: {
      type: 'filesystem',
      buildDependencies: {
         config: [__filename],
      },
   },
}))

if(mix.inProduction()) {
   mix.version();
   mix.webpackConfig({
      output: {
         // mix.version() only covers entry files, so lazy-loaded chunks need their own content hash
         chunkFilename: 'compiled_js/[name].[contenthash].js'
      },
   })
   // Replace (not merge) Mix's minimizer list: webpackConfig() concatenates arrays, which would keep Mix's own
   // Terser pass alongside ours and minify the bundle twice.
   // esbuild is far faster than Terser on our single ~5 MB bundle; same plugin, different minifier.
   mix.override(config => {
      config.optimization.minimize = true
      config.optimization.minimizer = [new TerserPlugin({
         minify: TerserPlugin.esbuildMinify,
         terserOptions: {
            target: 'es2019',
            drop: ['console'],
            legalComments: 'none',
         }
      })]
   })
}
