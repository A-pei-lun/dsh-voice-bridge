import {readFile,writeFile} from 'node:fs/promises';
const read = file => readFile(new URL(file,import.meta.url),'utf8');
const modules=await Promise.all(['src/capture.js','src/stream.js','src/voice-note.js','src/cloud.js','src/cloud-settings.js','src/view.js'].map(read));
const id=JSON.parse(await read('package.json')).name;
const code=`// Generated from src/ by node build.mjs.\nwindow.__ModuleLoader__.load({
  id: ${JSON.stringify(id)},
  factory(require) {
    const React = require('react'), h = React.createElement;
    ${modules.map(s=>s.replace(/^export /gm,'')).join('\n')}
    return {inject:['slots','locale'],apply:mountQwen};
  }
});\n`;
await writeFile(new URL('client.js',import.meta.url),code);
