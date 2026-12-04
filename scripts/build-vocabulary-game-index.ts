import {hydrateVocabulary} from '../server/word-chain/vocabulary/core';
import fs from 'node:fs';
import {baseEntries} from '../server/word-chain/vocabulary/core';
import {seedManifest} from '../server/word-chain/vocabulary/seed';
await hydrateVocabulary();
const rows=[...baseEntries().values()].map(e=>[e.word,e.status,e.confidence,e.difficulty,e.groups,e.variants]);
fs.writeFileSync('server/word-chain/vocabulary/game-seed.js','export default JSON.parse('+JSON.stringify(JSON.stringify({manifest:seedManifest,rows}))+');\n');
console.log('Published compact gameplay index:',rows.length);
