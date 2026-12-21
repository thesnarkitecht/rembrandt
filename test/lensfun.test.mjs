import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchLens } from '../src/lensfun.js';

const { lenses } = JSON.parse(readFileSync(new URL('../src/vendor/lensfun/lensfun.json', import.meta.url)));
const found = (name, make, crop = 1) => matchLens(lenses, name, make, crop)?.n;

test('Sigma\'s Art, Contemporary and EX lenses are not taken for one another', () => {
  assert.equal(found('50mm F1.4 DG HSM | Art 014', 'Canon'), 'Sigma 50mm f/1.4 DG HSM [A]');
  assert.equal(found('50mm f/1.4 EX DG HSM', 'Canon'), 'Sigma 50mm f/1.4 EX DG HSM');
  assert.equal(found('35mm F1.4 DG HSM | Art 012', 'Nikon'), 'Sigma 35mm f/1.4 DG HSM | A');
  assert.equal(found('150-600mm F5-6.3 DG OS HSM | Contemporary 015', 'Canon', 1.6), 'Sigma 150-600mm f/5-6.3 DG OS HSM | C');
  assert.equal(found('24-70mm F2.8 DG DN | Art 019', 'SONY'), '24-70mm F2.8 DG DN | Art 019');
});

test('other makers\' lenses still match', () => {
  assert.equal(found('RF24-70mm F2.8 L IS USM', 'Canon'), 'Canon RF 24-70mm F2.8L IS USM');
  assert.equal(found('FE 24-70mm F2.8 GM II', 'SONY'), 'FE 24-70mm f/2.8 GM II');
});
