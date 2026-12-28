import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { decodeBlocks, encodeBlocks, packReport } from '../src/transport.ts';
import { Uapki, UapkiError } from '../src/uapki.ts';

const file = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));
const SIGN_CERT = 'diia-test-sign-7775603.cer';
const ENCRYPT_CERT = 'diia-test-kep-7775604.cer';
const xml = file('report.xml');

let uapki: Uapki;
before(async () => {
  uapki = await Uapki.create();
  await uapki.addCert(file(SIGN_CERT));
  await uapki.addCert(file(ENCRYPT_CERT));
  await uapki.openKey(file('test-diia.p12'), 'testpassword');
});

test('підписує звіт за ДСТУ 4145 і перевіряє підпис', async () => {
  await uapki.selectKey('digitalSignature');
  const signed = await uapki.sign(xml, { allowExpiredCert: true });
  const { data, valid } = await uapki.verify(signed);
  assert.equal(valid, true);
  assert.deepEqual(data, xml);
});

test('помічає підміну одного байта у підписаному звіті', async () => {
  await uapki.selectKey('digitalSignature');
  const signed = await uapki.sign(xml, { allowExpiredCert: true });
  const at = Buffer.from(signed).indexOf('TESTOVA');
  assert.ok(at > 0);
  signed[at] = 'X'.charCodeAt(0);
  assert.equal((await uapki.verify(signed)).valid, false);
});

test('складає контейнер, який отримувач розшифровує до того самого звіту', async () => {
  const packed = await packReport(uapki, xml, {
    fileName: 'report.xml',
    taxpayerCode: '00000000',
    recipientCert: file(ENCRYPT_CERT),
    allowExpiredCert: true,
  });
  const blocks = decodeBlocks(packed);
  assert.deepEqual(blocks.map((b) => b.tag), ['TRANSPORTABLE', 'CERTCRYPT', 'UA1_CRYPT']);
  assert.deepEqual(blocks[1]!.data, file(ENCRYPT_CERT));
  assert.equal(Buffer.from(packed).includes('TESTOVA'), false, 'звіт має бути зашифрований');

  await uapki.selectKey('keyAgreement');
  const [inner] = decodeBlocks(await uapki.decrypt(blocks[2]!.data));
  assert.equal(inner!.tag, 'UA1_SIGN');
  const { data, valid } = await uapki.verify(inner!.data);
  assert.equal(valid, true);
  assert.deepEqual(data, xml);
});

test('шифрує звіт справжнім сертифікатом ДПС так, що відправник сам його не прочитає', async () => {
  const packed = await packReport(uapki, xml, {
    fileName: 'report.xml',
    taxpayerCode: '00000000',
    recipientCert: file('dps-encryption-2025-2027.cer'),
    allowExpiredCert: true,
  });
  await uapki.selectKey('keyAgreement');
  await assert.rejects(uapki.decrypt(decodeBlocks(packed)[2]!.data), /OTHER_RECIPIENT/);
});

test('не підписує простроченим сертифікатом без явного дозволу', async () => {
  await uapki.selectKey('digitalSignature');
  await assert.rejects(uapki.sign(xml), UapkiError);
});

test('не відкриває ключ із хибним паролем', async () => {
  const other = await Uapki.create();
  await assert.rejects(other.openKey(file('test-diia.p12'), 'wrong'), UapkiError);
});

test('відхиляє обрізаний контейнер', () => {
  const b = encodeBlocks([{ tag: 'UA1_SIGN', data: new Uint8Array(10) }]);
  assert.throws(() => decodeBlocks(b.subarray(0, 15)));
});
