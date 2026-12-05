// Generate src/api/types.gen.ts from src/api/schema.json (written by
// scripts/export_api_schema.py from the backend's Pydantic models).
//   node scripts/api-types.mjs          write the file
//   node scripts/api-types.mjs --check  exit 1 when it is out of date
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { compile } from 'json-schema-to-typescript'

const dir = fileURLToPath(new URL('../src/api/', import.meta.url))
const schema = JSON.parse(readFileSync(`${dir}schema.json`, 'utf8'))
const banner =
  '/* Generated from the backend models by `make api-types`. Do not edit by hand. */'

export async function render() {
  const ts = await compile(schema, 'GymSchedulerApi', {
    bannerComment: banner,
    unreachableDefinitions: true,
    additionalProperties: false,
    style: { singleQuote: true, semi: false, printWidth: 100 },
  })
  return ts
    .replace(/export interface GymSchedulerApi \{[^}]*\}\n+/, '') // root only collects $defs
    .replace(/\/\*\*\n \* This interface was referenced by[^/]*\*\/\n/g, '')
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = `${dir}types.gen.ts`
  const text = await render()
  if (process.argv.includes('--check')) {
    if (readFileSync(out, 'utf8') !== text) {
      console.error('src/api/types.gen.ts is out of date: run `make api-types`')
      process.exit(1)
    }
  } else {
    writeFileSync(out, text)
    console.log(`wrote ${out}`)
  }
}
