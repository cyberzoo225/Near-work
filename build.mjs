import {mkdir, readFile, writeFile, copyFile} from 'node:fs/promises';
const assets = {};
for (const file of ['index.html', 'style.css', 'app.js', 'i18n.js', 'policies.js']) {
  assets[file === 'index.html' ? '/' : '/' + file] = await readFile('public/' + file, 'utf8');
}
await mkdir('dist/server', {recursive:true});
await mkdir('dist/.openai', {recursive:true});
await copyFile('.openai/hosting.json', 'dist/.openai/hosting.json');
await writeFile('dist/server/index.js', 'const assets = ' + JSON.stringify(assets) + ';\n' + await readFile('worker.js','utf8'));
