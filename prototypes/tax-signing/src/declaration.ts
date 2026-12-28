import Big from 'big.js';

/** Суворий режим big.js: звичайні числа відхиляє, суми передаємо лише текстом. */
const Money = Big();
Money.strict = true;

/** Дані річної декларації F0103309 для ФОП 3 групи. Суми подаються текстом, наростаючим підсумком за рік. */
export interface Group3Declaration {
  taxpayer: { code: string; name: string; address: string; email?: string; phone?: string };
  /** Код податкової інспекції (чотири цифри) та її назва. */
  office: { code: string; name: string };
  year: number;
  /** Ставка єдиного податку: 3 для платників ПДВ, 5 для решти. */
  rate: 3 | 5;
  employees: number;
  activities: { code: string; name: string }[];
  income: string;
  /** Рядок 12 декларації за три квартали. */
  taxDeclaredBefore: string;
  /** Рядок 23 декларації за три квартали. */
  levyDeclaredBefore: string;
  /** Дата заповнення, ДДММРРРР. */
  filledOn: string;
}

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const tag = (name: string, value: string | number) => `<${name}>${escapeXml(String(value))}</${name}>`;

const amount = (text: string, field: string): Big => {
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new Error(`Неправильна сума в полі «${field}»: ${text}`);
  return new Money(text);
};

const percent = (sum: Big, rate: string) => sum.times(rate).div('100').round(2, Big.roundHalfUp);

export const buildGroup3Annual = (d: Group3Declaration): { fileName: string; xml: Uint8Array } => {
  if (!/^\d{10}$/.test(d.taxpayer.code)) throw new Error('РНОКПП має складатися з 10 цифр');
  if (!/^\d{4}$/.test(d.office.code)) throw new Error('Код податкової інспекції має складатися з 4 цифр');
  if (d.activities.length === 0) throw new Error('Потрібен щонайменше один вид діяльності');

  const income = amount(d.income, 'дохід');
  const tax = percent(income, String(d.rate));
  const levy = percent(income, '1');
  const taxBefore = amount(d.taxDeclaredBefore, 'податок за попередній період');
  const levyBefore = amount(d.levyDeclaredBefore, 'військовий збір за попередній період');
  const taxDue = tax.minus(taxBefore);
  const levyDue = levy.minus(levyBefore);
  if (taxDue.lt('0') || levyDue.lt('0')) {
    throw new Error('За попередній період задекларовано більше, ніж за рік: перевірте суми');
  }

  const region = String(Number(d.office.code.slice(0, 2)));
  const district = String(Number(d.office.code.slice(2)));
  const office = String(Number(d.office.code));
  const row = (name: string, value: Big) => tag(name, value.toFixed(2));

  const lines = [
    '<?xml version="1.0" encoding="windows-1251"?>',
    '<DECLAR xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="F0103309.xsd">',
    '<DECLARHEAD>',
    tag('TIN', d.taxpayer.code),
    tag('C_DOC', 'F01'),
    tag('C_DOC_SUB', '033'),
    tag('C_DOC_VER', '9'),
    tag('C_DOC_TYPE', 0),
    tag('C_DOC_CNT', 1),
    tag('C_REG', region),
    tag('C_RAJ', district),
    tag('PERIOD_MONTH', 12),
    tag('PERIOD_TYPE', 5),
    tag('PERIOD_YEAR', d.year),
    tag('C_STI_ORIG', office),
    tag('C_DOC_STAN', 1),
    tag('D_FILL', d.filledOn),
    '</DECLARHEAD>',
    '<DECLARBODY>',
    tag('HZ', 1),
    tag('HY', 1),
    tag('HZY', d.year),
    tag('HSTI', d.office.name),
    tag('HNAME', d.taxpayer.name),
    tag('HLOC', d.taxpayer.address),
    ...(d.taxpayer.email ? [tag('HEMAIL', d.taxpayer.email)] : []),
    ...(d.taxpayer.phone ? [tag('HTEL', d.taxpayer.phone)] : []),
    tag('HTIN', d.taxpayer.code),
    tag('HNACTL', d.employees),
    ...d.activities.map((a, i) => `<T1RXXXXG1S ROWNUM="${i + 1}">${escapeXml(a.code)}</T1RXXXXG1S>`),
    ...d.activities.map((a, i) => `<T1RXXXXG2S ROWNUM="${i + 1}">${escapeXml(a.name)}</T1RXXXXG2S>`),
    row(d.rate === 3 ? 'R005G3' : 'R006G3', income),
    row('R008G3', income),
    row(d.rate === 3 ? 'R010G3' : 'R011G3', tax),
    row('R012G3', tax),
    row('R013G3', taxBefore),
    row('R0141G3', taxDue),
    row('R014G3', taxDue),
    row('R023G3', levy),
    row('R024G3', levyBefore),
    row('R025G3', levyDue),
    tag('HFILL', d.filledOn),
    tag('HBOS', d.taxpayer.name),
    '</DECLARBODY>',
    '</DECLAR>',
  ];

  // Ім'я файлу: область, район, код платника, форма, версія, стан, тип, номер, період, рік, інспекція.
  const fileName = [
    d.office.code, d.taxpayer.code, 'F01', '033', '09', '1', '00', '0000001', '5', '12', d.year, d.office.code, '.xml',
  ].join('');

  return { fileName, xml: encodeWindows1251(lines.join('\n')) };
};

const byChar = new Map<string, number>();
const decoder = new TextDecoder('windows-1251');
for (let code = 0; code < 256; code++) byChar.set(decoder.decode(Uint8Array.of(code)), code);

/** Формат податкової вимагає windows-1251. Символ поза цим набором краще відхилити, ніж мовчки зіпсувати. */
export const encodeWindows1251 = (text: string): Uint8Array =>
  Uint8Array.from(text, (ch) => {
    const code = byChar.get(ch);
    if (code === undefined) throw new Error(`Символ «${ch}» не можна записати у файл для податкової`);
    return code;
  });
