import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { validateXML } from 'xmllint-wasm';
import { buildGroup3Annual, encodeWindows1251, type Group3Declaration } from '../src/declaration.ts';

const cp1251 = new TextDecoder('windows-1251');
const toUtf8 = (bytes: Uint8Array) => cp1251.decode(bytes).replace('encoding="windows-1251"', 'encoding="UTF-8"');
const schema = (name: string) => ({
  fileName: name,
  contents: toUtf8(readFileSync(new URL(`./fixtures/xsd/${name}`, import.meta.url))),
});

const validate = (contents: string) =>
  validateXML({
    xml: [{ fileName: 'declaration.xml', contents }],
    schema: [schema('F0103309.xsd')],
    preload: [schema('common_types.xsd')],
  });

const sample: Group3Declaration = {
  taxpayer: { code: '1234567890', name: 'Тестовий Їжак Ґрунтович', address: 'м. Київ, вул. Тестова, 1' },
  office: { code: '2650', name: 'Тестова ДПІ' },
  year: 2026,
  rate: 5,
  employees: 0,
  activities: [
    { code: '62.01', name: 'Комп’ютерне програмування' },
    { code: '71.12', name: 'Інжиніринг & консультування' },
  ],
  income: '1000000.33',
  taxDeclaredBefore: '37500.00',
  levyDeclaredBefore: '7500.00',
  filledOn: '15012027',
};

const field = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];

test('річна декларація відповідає схемі податкової', async () => {
  const r = await validate(toUtf8(buildGroup3Annual(sample).xml));
  assert.deepEqual(r.errors, []);
  assert.equal(r.valid, true);
});

test('схема справді ловить помилку', async () => {
  const xml = toUtf8(buildGroup3Annual(sample).xml);
  assert.equal((await validate(xml.replace('<HNACTL>0</HNACTL>', ''))).valid, false);
});

test('рахує податок і військовий збір за рік та до сплати', () => {
  const xml = toUtf8(buildGroup3Annual(sample).xml);
  assert.equal(field(xml, 'R006G3'), '1000000.33');
  assert.equal(field(xml, 'R011G3'), '50000.02');
  assert.equal(field(xml, 'R0141G3'), '12500.02');
  assert.equal(field(xml, 'R023G3'), '10000.00');
  assert.equal(field(xml, 'R025G3'), '2500.00');
});

test('платник ПДВ за ставкою 3% заповнює інші рядки', async () => {
  const xml = toUtf8(buildGroup3Annual({ ...sample, rate: 3, taxDeclaredBefore: '0' }).xml);
  assert.equal(field(xml, 'R005G3'), '1000000.33');
  assert.equal(field(xml, 'R010G3'), '30000.01');
  assert.equal(field(xml, 'R006G3'), undefined);
  assert.equal((await validate(xml)).valid, true);
});

test('складає назву файлу', () => {
  assert.equal(buildGroup3Annual(sample).fileName, '26501234567890F0103309100000000151220262650.xml');
});

test('відхиляє неправильні суми й символи', () => {
  assert.throws(() => buildGroup3Annual({ ...sample, income: '1 000,50' }));
  assert.throws(() => buildGroup3Annual({ ...sample, taxDeclaredBefore: '60000' }), /більше, ніж за рік/);
  assert.throws(() => encodeWindows1251('漢'));
});
