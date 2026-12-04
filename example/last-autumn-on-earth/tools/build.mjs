import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
const root = path.resolve(import.meta.dirname, '..');
const stub = { name: 'eztree-stub', setup(b) {
  b.onResolve({ filter: /^\.\/textures$/ }, (a) => a.importer.includes('ez-tree') ? { path: path.join(root, 'src/eztree-textures-stub.js') } : null);
} };
const r = await esbuild.build({ entryPoints: [path.join(root, 'src/main.js')], bundle: true, format: 'esm', external: ['three'], write: false, plugins: [stub], target: 'es2022', legalComments: 'none', minify: process.argv.includes('--min'), loader: { '.json': 'json' } });
const js = r.outputFiles[0].text;
const html = fs.readFileSync(path.join(root, 'src/index.html'), 'utf8').replace('/*__APP__*/', () => js.replace(/<\/script/g, '<\\/script'));
fs.writeFileSync(path.join(root, 'dist/index.html'), html);
console.log('built', (html.length / 1024).toFixed(0) + ' KB');
