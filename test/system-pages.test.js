import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('privacy and recovery pages expose clear, safe next steps', () => {
  const source = readFileSync(new URL('../src/pages/SystemPages.jsx', import.meta.url), 'utf8')

  assert.match(source, /Privacy Notice/)
  assert.match(source, /Office approval and privacy contacts/)
  assert.match(source, /Contact the implementing office for the applicable retention period/)
  assert.match(source, /title="Page not found"/)
  assert.match(source, /Return to home page/)
  assert.match(source, /Your session has ended/)
  assert.match(source, /Sign in again to access staff records and services/)
  assert.match(source, /Reload page/)
})
