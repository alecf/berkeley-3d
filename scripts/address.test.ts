import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AddressBook } from '../src/ui/address.ts'
const b = new AddressBook(JSON.parse(readFileSync(new URL('../public/data/addresses.json', import.meta.url), 'utf8')))
const top = (q: string) => b.search(q)[0]?.label
test('exact address, however it is typed', () => { for (const q of ['2460 Bancroft Way', '2460 bancroft', '2460 BANCROFT WY', '2460 Bancroft Way, Berkeley, CA 94704', '2460 bancroft way berkeley ca 94704', '2460 Bancroft Way Apt 3', '2460 Bancroft Way #3']) assert.equal(top(q), '2460 Bancroft Way', q) })
test('abbreviations and ordinals', () => { assert.equal(top('1920 shattuck ave'), '1920 Shattuck Avenue'); assert.match(top('1800 4th st') ?? '', /Fourth Street/); assert.match(top('mlk') ?? '', /Martin Luther King/) })
test('unmapped number falls back to a close one and says so', () => { const h = b.search('2461 Bancroft Way')[0]; assert.match(h.label, /Bancroft Way/); if (h.label !== '2461 Bancroft Way') assert.match(h.note, /Closest mapped address to 2461/) })
test('street only, nonsense and empty', () => { assert.equal(top('telegraph'), 'Telegraph Avenue'); assert.deepEqual(b.search('12 zzyzx road'), []); assert.deepEqual(b.search('  '), []); assert.deepEqual(b.search('2460'), []) })
test('city limits', () => { assert.ok(b.inCity(0, 0), 'downtown'); assert.ok(!b.inCity(-3000, -3100), 'Albany waterfront'); assert.ok(!b.inCity(1500, 2790), 'Oakland'); assert.ok(!b.inCity(-14000, 9000), 'San Francisco') })
