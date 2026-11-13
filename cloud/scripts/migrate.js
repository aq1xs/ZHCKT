import { readFileSync } from 'node:fs';
import { createRepository } from '../src/repository.js';
const repo = createRepository();
// A single explicit transaction; no database mutations during build or cold start.
const source = readFileSync(new URL('../src/schema.sql',import.meta.url),'utf8');
// Split our migration at top-level semicolons, preserving quoted strings and function bodies.
const statements = source.match(/(?:\$\$[\s\S]*?\$\$|'(?:''|[^'])*'|--[^\n]*|[^;])+;/g);
await repo.transaction(statements);
console.log('Cloud schema applied.');
